import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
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
  platform = await Platform.start({ TEST_TASKS: '1' });
  const started = await platform.startApi();
  ({ app } = started);
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  const { body } = await admin.call('GET', '/api/session');
  const { projects } = z.object({ projects: z.array(z.object({ id: z.string() })) }).parse(body);
  project = `/api/projects/${projects[0]?.id ?? ''}`;
  await readProject();
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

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

/** The plan of a new experiment on the two agents of test-experiments.ts, 12 tasks each. */
function planWith(changes: object = {}) {
  return {
    baselineId: null,
    compared: [],
    hypothesis: '',
    agentIds: [idOf(agents, 'Shop assistant'), idOf(agents, 'Code helper')],
    tasks: [],
    trialsPerTask: { main: 5, other: 5 },
    ...changes,
  };
}

const answerSchema = z.object({
  variable: z.string().nullable(),
  plan: z.looseObject({ presets: z.array(z.string()) }),
  review: z.object({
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
      expect.objectContaining({ id: upgrade.address.split('/').at(-1), variable: 'Harness version' }),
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
