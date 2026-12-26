import { readdirSync, readFileSync } from 'node:fs';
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

async function read(path: string): Promise<unknown> {
  const { status, body } = await admin.call('GET', `${project}/${path}`);
  expect(status).toBe(200);
  return body;
}

/** The one place a harness's name and version are typed. */
function onlyManifest(): unknown {
  const manifests = readdirSync(harnessesFolder)
    .sort()
    .map((folder) => join(harnessesFolder, folder, 'manifest.json'));
  return JSON.parse(readFileSync(manifests[0] ?? '', 'utf8'));
}

const hash: unknown = expect.stringMatching(/^[0-9a-f]{64}$/);

test('the first start seeds one project with one config, on the harness its manifest names', async () => {
  const harness = z.object({ name: z.string(), version: z.string() }).parse(onlyManifest());

  expect((await projects()).map(({ name }) => name)).toEqual(['Sample project']);
  const configs = await list('configs');
  expect(configs).toEqual([
    {
      versionId: expect.any(String) as unknown,
      name: 'House config',
      number: 1,
      harness,
      model: 'deepseek-v4-pro',
    },
  ]);

  // The defaults on the Settings sheet. Null is the model's own default.
  expect(await read(`config-versions/${configs[0]?.versionId ?? ''}`)).toEqual({
    ...configs[0],
    note: 'Made by setup',
    contentHash: hash,
    settings: {
      temperature: null,
      thinkingEffort: null,
      maxOutputTokens: null,
      stepBudget: 30,
      tokenBudget: 200_000,
    },
  });
});

test('the first start seeds one task, with its checks shown whole and no internet', async () => {
  const tasks = await list('tasks');
  expect(tasks).toEqual([
    {
      versionId: expect.any(String) as unknown,
      name: 'Order total',
      number: 1,
      checkTypes: ['final_answer_matches'],
      networkPolicy: 'no_internet',
    },
  ]);

  expect(await read(`task-versions/${tasks[0]?.versionId ?? ''}`)).toEqual({
    versionId: tasks[0]?.versionId,
    name: 'Order total',
    number: 1,
    note: 'Made by setup',
    contentHash: hash,
    question: 'orders.csv lists the orders of one day. Reply with the total of its amount column.',
    startingFiles: [{ path: 'orders.csv', content: 'order,amount\n2201,12\n2202,9\n2203,21\n' }],
    checks: [
      {
        name: 'Total stated',
        type: 'final_answer_matches',
        path: null,
        expected: String.raw`\b42\b`,
      },
    ],
    networkPolicy: 'no_internet',
    allowedDomains: [],
  });
});

test('starting again changes nothing', async () => {
  const before = [await projects(), await list('configs'), await list('tasks')];

  await platform.setUp();

  expect([await projects(), await list('configs'), await list('tasks')]).toEqual(before);
});

test.each(['config-versions', 'task-versions'])(
  'a version that is not there (%s)',
  async (kind) => {
    for (const id of ['not-an-id', '00000000-0000-7000-8000-000000000000']) {
      expect((await admin.call('GET', `${project}/${kind}/${id}`)).status).toBe(404);
    }
  },
);
