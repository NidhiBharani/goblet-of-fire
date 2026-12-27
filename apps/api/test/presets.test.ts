import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { z } from 'zod';
import { createConfig } from '../src/configs/create-config.js';
import { Database } from '../src/database/database.js';
import { newPassword, Platform, usePasswordLink, Visitor } from './platform.js';

let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;
let project: string;
let configs: Map<string, string>;
let tasks: Task[];
let agents: Map<string, string>;

beforeAll(async () => {
  platform = await Platform.start({ TEST_ACCOUNTS_PASSWORD: newPassword() });
  const started = await platform.startApi();
  ({ app } = started);
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  project = await projectNamed('Sample project');
  await readProject();
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

async function projectNamed(name: string): Promise<string> {
  const { body } = await admin.call('GET', '/api/session');
  const { projects } = z
    .object({ projects: z.array(z.object({ id: z.string(), name: z.string() })) })
    .parse(body);
  return `/api/projects/${projects.find((found) => found.name === name)?.id ?? ''}`;
}

const taskSchema = z.object({
  versionId: z.string(),
  agent: z.object({ name: z.string() }),
  tags: z.object({ measures: z.string() }),
});
type Task = z.infer<typeof taskSchema>;

async function readProject(): Promise<void> {
  const read = async (path: string) => (await admin.call('GET', `${project}/${path}`)).body;
  configs = new Map(
    z
      .array(z.object({ versionId: z.string(), name: z.string() }))
      .parse(await read('configs'))
      .map(({ name, versionId }) => [name, versionId]),
  );
  tasks = z.array(taskSchema).parse(await read('tasks'));
  agents = new Map(
    z
      .array(z.object({ id: z.string(), name: z.string() }))
      .parse(await read('agents'))
      .map(({ name, id }) => [name, id]),
  );
}

function idOf(found: Map<string, string>, name: string): string {
  const id = found.get(name);
  if (id === undefined) throw new Error(`There is no "${name}"`);
  return id;
}
const config = (name: string) => idOf(configs, name);

/** The plan of a new experiment, with what a test changes. */
function planWith(changes: object = {}) {
  return {
    baselineId: null,
    compared: [],
    hypothesis: '',
    agentIds: [],
    tasks: [],
    trialsPerTask: { main: 5, other: 5 },
    ...changes,
  };
}

const offerSchema = z.object({
  preset: z.string(),
  chosen: z.boolean(),
  mainTaskCount: z.number(),
  mainTaskCountAfter: z.number(),
  otherTaskCountAfter: z.number(),
  verdictPossible: z.boolean(),
  presets: z.array(z.string()),
  agentIds: z.array(z.string()),
  tasks: z.array(z.object({ taskVersionId: z.string(), main: z.boolean() })),
  configs: z
    .object({
      baselineId: z.string().nullable(),
      compared: z.array(z.object({ configVersionId: z.string(), label: z.string() })),
    })
    .nullable(),
  missing: z.array(z.string()),
  statement: z.string().nullable(),
});

const answerSchema = z.object({
  variable: z.string().nullable(),
  plan: z.looseObject({ presets: z.array(z.string()) }),
  review: z.object({
    presets: z.array(offerSchema),
    trialCount: z.number(),
    configCount: z.number(),
    readiness: z.array(z.object({ state: z.string(), text: z.string() })),
  }),
});

/** Saves a plan as a new draft and returns the address with the answer. */
async function save(plan: object) {
  const made = await admin.call('POST', `${project}/experiments`, { name: 'Preset' });
  const address = `${project}/experiments/${z.object({ id: z.string() }).parse(made.body).id}`;
  const { status, body } = await admin.call('PUT', address, { name: 'Preset', plan });
  return { address, status, body };
}

async function saved(plan: object) {
  const { address, status, body } = await save(plan);
  expect(status, JSON.stringify(body)).toBe(200);
  return { address, body, ...answerSchema.parse(body) };
}

/** What choosing or leaving out a preset does to a plan. */
async function offerOf(preset: string, plan: object) {
  const { review } = await saved(plan);
  const offer = review.presets.find((one) => one.preset === preset);
  if (!offer) throw new Error(`${preset} is not offered`);
  return offer;
}

test('all five presets are offered, and one that cannot be filled in says what to set up first', async () => {
  // The project as setup makes it: one config, one task, one model entry and one harness build.
  const { review } = await saved(planWith());

  expect(
    review.presets.map(({ preset, mainTaskCount, missing }) => [preset, mainTaskCount, missing]),
  ).toEqual([
    [
      'model comparison',
      1,
      ['Add a second model entry, then make a config that differs from another only in the model.'],
    ],
    ['harness comparison', 1, ['Make a config that differs from another only in the harness.']],
    [
      'harness upgrade',
      1,
      ['Make a config that differs from another only in the harness version.'],
    ],
    [
      'skill impact',
      0,
      [
        'Make a config that differs from another only in the skills.',
        'Tag a task of the chosen agents as a skill task.',
      ],
    ],
    [
      'memory impact',
      0,
      [
        'Make a config that differs from another only in the memory.',
        'Tag a task of the chosen agents as a memory task.',
      ],
    ],
  ]);
  expect(review.presets.map(({ configs }) => configs)).toEqual([null, null, null, null, null]);
});

test('the presets are stored in the plan and are the variable of the experiment', async () => {
  const none = await saved(planWith());
  expect(none).toMatchObject({ variable: null, plan: { presets: [] } });

  const presets = ['model comparison', 'harness comparison'];
  const both = await saved(planWith({ presets }));

  expect(both).toMatchObject({ variable: 'Model, harness', plan: { presets } });
  expect((await admin.call('GET', both.address)).body).toEqual(both.body);
  const upgrade = await saved(planWith({ presets: ['harness upgrade'] }));
  const { body: list } = await admin.call('GET', `${project}/experiments`);
  expect(list).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: upgrade.address.split('/').at(-1),
        variable: 'Harness version',
      }),
    ]),
  );
});

test('only the memory, harness and model presets can be combined, each once', async () => {
  const refused = [
    ['model comparison', 'harness upgrade'],
    ['skill impact', 'memory impact'],
    ['model comparison', 'model comparison'],
  ];
  for (const presets of refused) {
    const { status, body } = await save(planWith({ presets }));
    expect(status, presets.join()).toBe(400);
    expect(JSON.stringify(body)).toContain(
      'Only memory impact, harness comparison and model comparison can be combined, each once',
    );
  }
});

describe('with two models and two builds of one harness', () => {
  let agentIds: string[];

  beforeAll(async () => {
    await platform.setUp({ env: { TEST_TASKS: '1' } });
    await readProject();
    // 12 tasks each, as test-experiments.ts says: 12 memory tasks, and 4 skill tasks of the other 12.
    agentIds = [idOf(agents, 'Shop assistant'), idOf(agents, 'Code helper')];
  });

  /** Every task of the two agents, with these as the main tasks. */
  const tasksWithMain = (isMain: (task: Task) => boolean) =>
    tasks
      .filter(({ agent }) => ['Shop assistant', 'Code helper'].includes(agent.name))
      .map((task) => ({ taskVersionId: task.versionId, main: isMain(task) }));

  test('model comparison fills in two configs that differ only in the model, and every task as a main task', async () => {
    const offer = await offerOf('model comparison', planWith({ agentIds }));

    expect(offer).toMatchObject({
      chosen: false,
      mainTaskCount: 24,
      verdictPossible: true,
      presets: ['model comparison'],
      agentIds,
      configs: {
        baselineId: config('House config'),
        compared: [{ configVersionId: config('Second model'), label: 'Second model v1' }],
      },
      missing: [],
    });
    expect(offer.tasks).toEqual(tasksWithMain(() => true));
  });

  /** The names of the baseline and of the compared configs that pressing a preset fills in. */
  async function filledBy(preset: string, plan: object) {
    const { configs: filled } = await offerOf(preset, plan);
    if (!filled) return null;
    const names = new Map([...configs].map(([name, id]) => [id, name]));
    return [filled.baselineId ?? '', ...filled.compared.map((one) => one.configVersionId)].map(
      (id) => names.get(id),
    );
  }

  test('harness upgrade fills in two builds of one harness, from the older to the newer', async () => {
    expect(await filledBy('harness upgrade', planWith({ agentIds }))).toEqual([
      'Second build',
      'House config',
    ]);
    // The newest build has nothing to be upgraded to, so it does not stay the baseline.
    const onNewest = planWith({ agentIds, baselineId: config('House config') });
    expect(await filledBy('harness upgrade', onNewest)).toEqual(['Second build', 'House config']);
  });

  test('a baseline and a label the person chose stay when they fit the preset', async () => {
    const plan = planWith({
      agentIds,
      baselineId: config('Second build'),
      compared: [{ configVersionId: config('Second model and build'), label: 'Qwen' }],
    });

    const offer = await offerOf('model comparison', plan);

    expect(offer.configs).toEqual({
      baselineId: config('Second build'),
      compared: [{ configVersionId: config('Second model and build'), label: 'Qwen' }],
    });
  });

  test('memory impact picks the memory tasks and skill impact the skill tasks, and both wait for a config', async () => {
    const memory = await offerOf('memory impact', planWith({ agentIds }));
    expect(memory).toMatchObject({
      mainTaskCount: 12,
      verdictPossible: true,
      configs: null,
      missing: ['Make a config that differs from another only in the memory.'],
    });
    expect(memory.tasks).toEqual(tasksWithMain(({ tags }) => tags.measures === 'memory'));

    const skill = await offerOf('skill impact', planWith({ agentIds }));
    expect(skill).toMatchObject({
      mainTaskCount: 4,
      verdictPossible: false,
      configs: null,
      missing: ['Make a config that differs from another only in the skills.'],
    });
    expect(skill.tasks).toEqual(tasksWithMain(({ tags }) => tags.measures === 'skill'));
  });

  test('with no agent chosen a preset covers every agent with tasks', async () => {
    const offer = await offerOf('model comparison', planWith());

    expect([...offer.agentIds].sort()).toEqual(
      [...new Set(tasks.map((t) => idOf(agents, t.agent.name)))].sort(),
    );
    expect(offer.tasks).toEqual(
      tasks.map(({ versionId }) => ({ taskVersionId: versionId, main: true })),
    );
  });

  test('the harness preset states that memory is part of what differs', async () => {
    const statement =
      'Memory is part of what differs between two harnesses, so a change is not the effect of the harness alone.';
    const { review } = await saved(planWith());

    expect(review.presets.map((offer) => offer.statement)).toEqual([
      null,
      statement,
      null,
      null,
      null,
    ]);
  });

  test('a second model or build without a config that uses it asks only for the config', async () => {
    const sample = project;
    project = await projectNamed('Other project');
    try {
      const { review } = await saved({ ...planWith(), agentIds: [] });
      expect(review.presets.map(({ missing }) => missing[0])).toEqual(
        expect.arrayContaining([
          'Make a config that differs from another only in the model.',
          'Make a config that differs from another only in the harness version.',
        ]),
      );
    } finally {
      project = sample;
    }
  });

  describe('and a second harness', () => {
    // Isolate these comparisons from the script configs which already form a second pair.
    beforeAll(async () => {
      for (const name of ['Script tools', 'Script comparison']) {
        const response = await admin.call('GET', project + '/config-versions/' + config(name));
        const { configId } = z.object({ configId: z.guid() }).parse(response.body);
        expect(
          (await admin.call('POST', project + '/items/config/' + configId + '/archive')).status,
        ).toBe(201);
      }
      await readProject();
    });
    async function addOtherHarness(name: string, stepBudget: number): Promise<void> {
      if (configs.has(name)) return;
      const database = new Database(platform.settings());
      try {
        const seeded = await database.configVersion.findUniqueOrThrow({
          where: { id: config('House config') },
          include: { config: true, harnessBuild: true, modelEntry: true },
        });
        const { projectId, createdById } = seeded.config;
        const build = await database.harnessBuild.findFirstOrThrow({
          where: { name: { not: seeded.harnessBuild.name }, status: { installed: true } },
        });
        await createConfig(database, {
          projectId,
          createdById,
          name,
          note: 'Made for a test',
          harnessBuild: build,
          modelEntry: seeded.modelEntry,
          settings: {
            temperature: null,
            thinkingEffort: null,
            maxOutputTokens: null,
            stepBudget,
            tokenBudget: 200_000,
          },
        });
      } finally {
        await database.$disconnect();
      }
      await readProject();
    }

    /** The plan after a preset is pressed, as the plan's page makes it. */
    async function pressed(preset: string, plan: object) {
      const { presets, agentIds, tasks, configs } = await offerOf(preset, plan);
      expect(configs, preset).not.toBeNull();
      return { ...plan, presets, agentIds, tasks, ...configs };
    }

    test('presets that share no baseline are not filled in together', async () => {
      // It differs only in the harness from Fewer steps, which has no pair on another model.
      await addOtherHarness('Other harness, fewer steps', 20);
      expect(await filledBy('harness comparison', planWith({ agentIds }))).toEqual([
        'Fewer steps',
        'Other harness, fewer steps',
      ]);

      const plan = await pressed('model comparison', planWith({ agentIds }));
      expect(await offerOf('harness comparison', plan)).toMatchObject({
        configs: null,
        missing: [
          'No config can be the baseline of all these presets. Make configs that each differ from the same one only in the model or only in the harness.',
        ],
      });
    });

    test('two presets combined have one baseline, whose trials are counted once', async () => {
      await addOtherHarness('Other harness', 30);

      const model = await pressed('model comparison', planWith({ agentIds }));
      const both = await pressed('harness comparison', model);

      const { plan, review, variable } = await saved(both);
      expect(variable).toBe('Model, harness');
      expect(plan).toMatchObject({
        presets: ['model comparison', 'harness comparison'],
        baselineId: config('House config'),
        compared: [
          { configVersionId: config('Second model') },
          { configVersionId: config('Other harness') },
        ],
        tasks: tasksWithMain(() => true),
      });
      // 3 configs x 24 tasks x 5 trials, where two experiments apart would have 480.
      expect(review).toMatchObject({ configCount: 3, trialCount: 360 });

      // Taking one out again leaves the other.
      expect(await pressed('model comparison', both)).toMatchObject({
        presets: ['harness comparison'],
        baselineId: config('House config'),
        compared: [{ configVersionId: config('Other harness') }],
      });
    });

    test('memory impact decides the main tasks of a combination, and without it every task is one', async () => {
      await addOtherHarness('Other harness', 30);
      const presets = ['model comparison', 'harness comparison'];
      const compared = ['Second model', 'Other harness'].map((name) => ({
        configVersionId: config(name),
        label: name,
      }));
      const plan = planWith({ agentIds, baselineId: config('House config'), compared, presets });
      const memoryTasks = tasksWithMain(({ tags }) => tags.measures === 'memory');
      expect(memoryTasks.filter(({ main }) => main)).toHaveLength(12);

      const added = await offerOf('memory impact', plan);
      expect(added.presets).toEqual([...presets, 'memory impact']);
      expect(added).toMatchObject({ mainTaskCountAfter: 12, otherTaskCountAfter: 12 });
      expect(added.tasks).toEqual(memoryTasks);

      const withMemory = { ...plan, presets: added.presets, tasks: added.tasks };
      const other = await offerOf('model comparison', withMemory);
      expect(other).toMatchObject({ presets: ['harness comparison', 'memory impact'] });
      expect(other.tasks).toEqual(memoryTasks);

      const removed = await offerOf('memory impact', withMemory);
      expect(removed).toMatchObject({ chosen: true, presets, configs: { compared } });
      expect(removed).toMatchObject({ mainTaskCountAfter: 24, otherTaskCountAfter: 0 });
      expect(removed.tasks).toEqual(tasksWithMain(() => true));
    });

    test('a preset that cannot be combined with the others takes their place', async () => {
      const model = await pressed('model comparison', planWith({ agentIds }));

      expect(await pressed('harness upgrade', model)).toMatchObject({
        presets: ['harness upgrade'],
        baselineId: config('Second build'),
        compared: [{ configVersionId: config('House config') }],
      });
    });

    test('a preset can always be taken out, and the last one leaves the plan as it is', async () => {
      const model = await pressed('model comparison', planWith({ agentIds }));
      expect(await pressed('model comparison', model)).toEqual({ ...model, presets: [] });

      // Nothing has memory, so what stays cannot be filled in anew.
      const presets = ['model comparison', 'memory impact'];
      expect(await offerOf('model comparison', { ...model, presets })).toMatchObject({
        presets: ['memory impact'],
        configs: { baselineId: model.baselineId, compared: model.compared },
        missing: [],
      });
    });
  });

  test('memory, model and harness share one baseline and skill impact varies skills alone', async () => {
    const { modelEntryId, harnessBuildId, settings } = z
      .object({
        modelEntryId: z.guid(),
        harnessBuildId: z.guid(),
        settings: z.record(z.string(), z.unknown()),
      })
      .parse(
        (await admin.call('GET', project + '/config-versions/' + config('House config'))).body,
      );
    for (const [name, delta] of [
      ['Memory off', { memoryMode: 'off' }],
      ['Skills off', { skills: 'off' }],
    ] as const) {
      const response = await admin.call('POST', project + '/configs', {
        name,
        reason: 'Isolate one setting',
        modelEntryId,
        harnessBuildId,
        settings: { ...settings, ...delta },
      });
      expect(response.status, JSON.stringify(response.body)).toBe(201);
    }
    await readProject();
    const base = planWith({ agentIds, baselineId: config('House config') });
    expect(await filledBy('skill impact', base)).toEqual(['House config', 'Skills off']);
    const offer = await offerOf('memory impact', {
      ...base,
      presets: ['model comparison', 'harness comparison'],
    });
    expect(offer.configs).toMatchObject({
      baselineId: config('House config'),
      compared: [
        { configVersionId: config('Second model') },
        { configVersionId: config('Other harness') },
        { configVersionId: config('Memory off') },
      ],
    });
    const { review } = await saved({
      ...base,
      ...offer.configs,
      presets: offer.presets,
      tasks: offer.tasks,
    });
    expect(review.readiness.filter((r) => r.state === 'warning')).toEqual([]);
  });

  test('a preset whose comparison is no longer in the plan is a warning', async () => {
    const compared = [{ configVersionId: config('Fewer steps'), label: 'Fewer steps' }];
    const presets = ['model comparison'];
    const baselineId = config('House config');

    const { review } = await saved(planWith({ agentIds, baselineId, compared, presets }));
    expect(review.readiness).toContainEqual({
      state: 'warning',
      text: 'Model comparison is chosen, but no compared config differs from the baseline only in the model',
    });

    const holds = [{ configVersionId: config('Second model'), label: 'Second model' }];
    const sound = await saved(planWith({ agentIds, baselineId, compared: holds, presets }));
    expect(sound.review.readiness.map(({ text }) => text).join()).not.toContain('is chosen');
  });
});
