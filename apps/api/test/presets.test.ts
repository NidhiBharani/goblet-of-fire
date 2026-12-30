import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { z } from 'zod';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { newPassword, Platform, usePasswordLink, Visitor, type TestConfig } from './platform.js';

let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;
let project: string;
let tasks: Task[];
let taskSetVersionId: string;
let firstPublication: string;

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
  tags: z.object({ measures: z.string() }),
});
type Task = z.infer<typeof taskSchema>;

async function readProject(): Promise<void> {
  const read = async (path: string) => (await admin.call('GET', `${project}/${path}`)).body;
  const versions = z
    .array(z.object({ id: z.guid() }))
    .parse(await read('task-sets/' + (project.split('/').at(-1) ?? '') + '/versions'));
  taskSetVersionId = versions[0]?.id ?? '';
  firstPublication = versions.at(-1)?.id ?? '';
  tasks = z
    .array(taskSchema)
    .parse(await read('task-versions?taskSetVersionId=' + taskSetVersionId));
}

/** The plan of a new experiment, with what a test changes. */
function planWith(changes: object = {}) {
  return {
    baselineId: null,
    compared: [],
    hypothesis: '',
    taskSetVersionId,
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
  tasks: z.array(z.object({ taskVersionId: z.string(), main: z.boolean() })),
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

test('all five presets are offered, and one without tasks to pick says what to set up first', async () => {
  // The project as setup makes it, with one task.
  const { review } = await saved(planWith());

  expect(
    review.presets.map(({ preset, mainTaskCount, missing }) => [preset, mainTaskCount, missing]),
  ).toEqual([
    ['model comparison', 1, []],
    ['harness comparison', 1, []],
    ['harness upgrade', 1, []],
    ['skill impact', 0, ['Tag a task in this set as a skill task.']],
    ['memory impact', 0, ['Tag a task in this set as a memory task.']],
  ]);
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
  beforeAll(async () => {
    await platform.setUp({ env: { TEST_TASKS: '1' } });
    await readProject();
  });

  /** Every published task, in publication order. */
  const tasksWithMain = (isMain: (task: Task) => boolean) =>
    tasks.map((task) => ({ taskVersionId: task.versionId, main: isMain(task) }));

  test('model comparison makes every task a main task', async () => {
    const offer = await offerOf('model comparison', planWith());

    expect(offer).toMatchObject({
      chosen: false,
      mainTaskCount: 56,
      verdictPossible: true,
      presets: ['model comparison'],
      missing: [],
    });
    expect(offer.tasks).toEqual(tasksWithMain(() => true));
  });

  test('memory impact picks the memory tasks and skill impact the skill tasks', async () => {
    const memory = await offerOf('memory impact', planWith());
    expect(memory).toMatchObject({ mainTaskCount: 12, verdictPossible: true, missing: [] });
    expect(memory.tasks).toEqual(tasksWithMain(({ tags }) => tags.measures === 'memory'));

    const skill = await offerOf('skill impact', planWith());
    expect(skill).toMatchObject({ mainTaskCount: 4, verdictPossible: false, missing: [] });
    expect(skill.tasks).toEqual(tasksWithMain(({ tags }) => tags.measures === 'skill'));
  });

  test('an earlier publication can be planned without taking newer tasks', async () => {
    const offer = await offerOf(
      'model comparison',
      planWith({ taskSetVersionId: firstPublication }),
    );
    expect(offer.tasks).toEqual([{ taskVersionId: tasks[0]?.versionId, main: true }]);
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

  /** The plan after a preset is pressed, as the plan's page makes it. */
  async function pressed(preset: string, plan: object) {
    const { presets, tasks } = await offerOf(preset, plan);
    return { ...plan, presets, tasks };
  }

  test('memory impact decides the main tasks of a combination, and without it every task is one', async () => {
    const presets = ['model comparison', 'harness comparison'];
    const plan = await pressed('harness comparison', await pressed('model comparison', planWith()));
    expect(plan).toMatchObject({ presets, tasks: tasksWithMain(() => true) });
    const memoryTasks = tasksWithMain(({ tags }) => tags.measures === 'memory');
    expect(memoryTasks.filter(({ main }) => main)).toHaveLength(12);

    const added = await offerOf('memory impact', plan);
    expect(added.presets).toEqual([...presets, 'memory impact']);
    expect(added).toMatchObject({ mainTaskCountAfter: 12, otherTaskCountAfter: 44 });
    expect(added.tasks).toEqual(memoryTasks);

    const withMemory = { ...plan, presets: added.presets, tasks: added.tasks };
    expect(await offerOf('model comparison', withMemory)).toMatchObject({
      presets: ['harness comparison', 'memory impact'],
      tasks: memoryTasks,
    });
    expect(await offerOf('memory impact', withMemory)).toMatchObject({
      chosen: true,
      presets,
      mainTaskCountAfter: 56,
      otherTaskCountAfter: 0,
      tasks: tasksWithMain(() => true),
    });
  });

  test('a preset that cannot be combined with the others takes their place', async () => {
    const model = await pressed('model comparison', planWith());
    expect(await pressed('harness upgrade', model)).toMatchObject({ presets: ['harness upgrade'] });
  });

  test('a preset can always be taken out, and the last one leaves the plan as it is', async () => {
    const model = await pressed('model comparison', planWith());
    expect(await pressed('model comparison', model)).toEqual({ ...model, presets: [] });
  });

  test('a preset whose comparison is no longer in the plan is a warning', async () => {
    const readinessOf = async (compared: TestConfig) => {
      const id = project.split('/').at(-1) ?? '';
      const main = ['Recall 01, second model only'];
      const address = await makeDraft(admin, id, { compared: [compared], main });
      const { name, plan } = await readExperiment(admin, address);
      const presets = ['model comparison'];
      const { status } = await admin.call('PUT', address, { name, plan: { ...plan, presets } });
      expect(status).toBe(200);
      return (await readExperiment(admin, address)).review.readiness;
    };
    expect(await readinessOf('Fewer steps')).toContainEqual({
      state: 'warning',
      text: 'Model comparison is chosen, but no compared config differs from the baseline only in the model',
    });
    const sound = await readinessOf('Second model');
    expect(sound.map(({ text }) => text).join()).not.toContain('is chosen');
  });
});
