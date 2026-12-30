import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { harnessesFolder, newPassword, Platform, usePasswordLink, Visitor } from './platform.js';

let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;
let project: string;

beforeAll(async () => {
  platform = await Platform.start();
  const started = await platform.startApi();
  ({ app } = started);
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  const [first] = await projects();
  project = `/api/projects/${first?.id ?? ''}`;
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

async function projects() {
  const { body } = await admin.call('GET', '/api/session');
  const named = z.object({ id: z.string(), name: z.string() });
  return z.object({ projects: z.array(named) }).parse(body).projects;
}

/** What a list route answers: at least the id of each version it names. */
async function list(kind: 'configs' | 'tasks') {
  const { status, body } = await admin.call('GET', `${project}/${kind}`);
  expect(status).toBe(200);
  return z.array(z.looseObject({ versionId: z.string() })).parse(body);
}

async function readAgents() {
  return z.array(z.looseObject({ id: z.string() })).parse(await read('agents'));
}

async function read(path: string): Promise<unknown> {
  const { status, body } = await admin.call('GET', `${project}/${path}`);
  expect(status).toBe(200);
  return body;
}

/** The default harness, from the one place its name and version are typed. */
function firstManifest(): unknown {
  const marked = globSync('*/manifest.json', { cwd: harnessesFolder })
    .map((file) =>
      z
        .object({ default: z.boolean().optional(), name: z.string(), version: z.string() })
        .parse(JSON.parse(readFileSync(join(harnessesFolder, file), 'utf8'))),
    )
    .filter((manifest) => manifest.default);
  expect(marked).toHaveLength(1);
  return marked[0];
}

const anyId: unknown = expect.any(String);
const hash: unknown = expect.stringMatching(/^[0-9a-f]{64}$/);

test('the first start seeds one project with one config, on the harness its manifest names', async () => {
  const harness = z.object({ name: z.string(), version: z.string() }).parse(firstManifest());

  expect((await projects()).map(({ name }) => name)).toEqual(['Sample project']);
  const configs = await list('configs');
  expect(configs).toEqual([
    {
      versionId: anyId,
      configId: anyId,
      ownerId: anyId,
      name: 'House config',
      number: 1,
      harness,
      model: 'gpt-6-luna',
    },
  ]);

  // The defaults on the Settings sheet. Null is the model's own default.
  expect(await read(`config-versions/${configs[0]?.versionId ?? ''}`)).toEqual({
    ...configs[0],
    note: 'Made by setup',
    startedFromId: null,
    warning: null,
    savedById: null,
    createdAt: anyId,
    contentHash: hash,
    harnessBuildId: anyId,
    modelEntryId: anyId,
    settings: {
      temperature: null,
      thinkingEffort: null,
      maxOutputTokens: null,
      stepBudget: 30,
      tokenBudget: 200_000,
      memoryMode: 'on',
      tools: null,
      skills: 'own_and_profile',
      profiles: { mode: 'none' },
    },
  });
});

test('setup pins a runnable House pair and four starter harnesses with independent resources', async () => {
  const model = await read('model-configs');
  expect(model).toMatchObject([
    {
      name: 'House model',
      number: 1,
      model: 'gpt-6-luna',
      modelEntryNumber: 1,
      settings: { temperature: null, thinkingEffort: null, maxOutputTokens: 65_536 },
    },
  ]);
  const pin = z.object({ name: z.string(), versionId: z.guid() });
  const [house] = pin.array().parse(model);
  const harnesses = await read('harness-configs');
  const saved = pin.array().parse(harnesses);
  expect(saved.map((v) => v.name).sort()).toEqual([
    'Coding',
    'File analysis',
    'Focused business',
    'House harness',
    'Mixed use',
  ]);
  for (const v of saved.filter((v) => v.name !== 'House harness')) {
    expect(await read('harness-config-versions/' + v.versionId)).toMatchObject({
      number: 1,
      settings: {
        instructions: anyId,
        skillVersionIds: [anyId],
        seedMemoryVersionId: anyId,
        memoryMode: 'on_from_seed',
      },
    });
  }
  const pair = {
    modelConfigVersionId: house?.versionId,
    harnessConfigVersionId: saved.find((v) => v.name === 'House harness')?.versionId,
  };
  const resolved = await admin.call('POST', project + '/resolve-config', pair);
  expect(resolved.status).toBe(201);
  expect(resolved.body).toMatchObject({
    ...pair,
    name: 'House model v1 / House harness v1',
    harness: z.object({ name: z.string(), version: z.string() }).parse(firstManifest()),
    harnessSettings: {
      instructions: '',
      memoryMode: 'on',
      stepBudget: 30,
      tokenBudget: 200000,
      skillVersionIds: [],
    },
  });
});

test('the sample project starts without agents or deployments', async () => {
  expect(await readAgents()).toEqual([]);
  expect(await read('deployments')).toEqual([]);
});

test('the first start seeds one task in Project tasks, with all checks and no internet', async () => {
  const tasks = await list('tasks');
  expect(tasks).toMatchObject([
    {
      versionId: anyId,
      taskId: anyId,
      name: 'Order total',
      number: 1,
      agent: null,
      taskSetName: 'Project tasks',
      tags: { focus: 'File analysis', measures: 'control' },
      checkTypes: ['final_answer_matches'],
      networkPolicy: 'no_internet',
      allowedDomains: [],
    },
  ]);

  expect(await read(`task-versions/${tasks[0]?.versionId ?? ''}`)).toMatchObject({
    versionId: tasks[0]?.versionId,
    name: 'Order total',
    number: 1,
    agent: null,
    taskSetName: 'Project tasks',
    tags: { focus: 'File analysis', measures: 'control' },
    note: 'Made by setup',
    contentHash: hash,
    sessionCount: 1,
    question: 'orders.csv lists the orders of one day. Reply with the total of its amount column.',
    startingFiles: [{ path: 'orders.csv', content: 'order,amount\n2201,12\n2202,9\n2203,21\n' }],
    checks: [],
    steps: [
      {
        checks: [
          {
            name: 'Total stated',
            type: 'final_answer_matches',
            path: null,
            expected: String.raw`\b42\b`,
          },
        ],
      },
    ],
    networkPolicy: 'no_internet',
    allowedDomains: [],
  });
});

test('starting again changes nothing', async () => {
  const readAll = async () => [
    await projects(),
    await list('configs'),
    await read('model-config-versions'),
    await read('harness-config-versions'),
    await readAgents(),
    await list('tasks'),
  ];
  const before = await readAll();

  await platform.setUp();

  expect(await readAll()).toEqual(before);
});

test.each(['config-versions', 'task-versions'])(
  'a version that is not there (%s)',
  async (kind) => {
    for (const id of ['not-an-id', '00000000-0000-7000-8000-000000000000']) {
      expect((await admin.call('GET', `${project}/${kind}/${id}`)).status).toBe(404);
    }
  },
);
