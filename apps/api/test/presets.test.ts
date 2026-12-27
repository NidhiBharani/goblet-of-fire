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
    [
      'harness comparison',
      1,
      [
        'Install a second harness, then make a config that differs from another only in the harness.',
      ],
    ],
    [
      'harness upgrade',
      1,
      [
        'Install a second build of the same harness, then make a config that differs from another only in the harness version.',
      ],
    ],
    [
      'skill impact',
      0,
      [
        'No config has a skill. Make two configs that differ only in one skill.',
        'Tag a task of the chosen agents as a skill task.',
      ],
    ],
    [
      'memory impact',
      0,
      [
        'No installed harness has memory. Install one that has it, then make two configs that differ only in memory.',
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
});
