import { globSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { newPassword, Platform, usePasswordLink, Visitor } from './platform.js';

const taskSchema = z.object({
  name: z.string(),
  question: z.string(),
  startingFiles: z.array(z.object({ path: z.string(), content: z.string() })),
  checks: z.array(z.unknown()).nonempty(),
  networkPolicy: z.string(),
  allowedDomains: z.array(z.string()),
});

let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;
let project: string;
let tasks: Map<string, z.infer<typeof taskSchema>>;

beforeAll(async () => {
  platform = await Platform.start();
  const started = await platform.startApi();
  ({ app } = started);
  admin = new Visitor(started.origin);
  // The setting is off on the first start, and on from the second.
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  await platform.setUp({ env: { TEST_TASKS: '1' } });
  await platform.setUp({ env: { TEST_TASKS: '1' } });
  tasks = await readTasks();
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

async function readTasks() {
  const session = await admin.call('GET', '/api/session');
  const { projects } = z
    .object({ projects: z.array(z.object({ id: z.string() })) })
    .parse(session.body);
  project = `/api/projects/${projects[0]?.id ?? ''}`;
  const list = z
    .array(z.object({ versionId: z.string(), agent: z.object({ name: z.string() }) }))
    .parse((await admin.call('GET', `${project}/tasks`)).body)
    // Those that experiments run are in test-experiments.test.ts.
    .filter(({ agent }) => ['File analyst', 'Platform tester'].includes(agent.name));
  const versions = await Promise.all(
    list.map(async ({ versionId }) => {
      const { body } = await admin.call('GET', `${project}/task-versions/${versionId}`);
      return taskSchema.parse(body);
    }),
  );
  expect(new Set(versions.map(({ name }) => name)).size).toBe(versions.length);
  return new Map(versions.map((version) => [version.name, version]));
}

/** The script a question picks: the marker's format is in apps/canned-model/README.md. */
function scriptOf(name: string): string | undefined {
  return /\[canned-model: ([^\]]+)\]/.exec(tasks.get(name)?.question ?? '')?.[1];
}

/** Every script the canned model loads in Compose, by name, as text. */
const scripts = new Map(
  globSync(['apps/canned-model/scripts/*.json', 'python/harnesses/*/scripts/*.json'], {
    cwd: resolve(import.meta.dirname, '../../..'),
  }).map((file) => [
    basename(file, '.json'),
    readFileSync(resolve(import.meta.dirname, '../../..', file), 'utf8'),
  ]),
);

test('each case a later test needs is an ordinary task whose question picks its script', () => {
  // The script's own words show that the task meets the case it is named for.
  const cases: Record<string, string> = {
    'Visible reasoning': '"reasoning": "12 and 9 make 21',
    'Suggestion evidence': 'wrong_tool',
    'Missing evidence': 'wrong_tool',
    'Wrong answer': 'The total is 41.',
    'Harness crash': 'kill -KILL',
    'Endless loop': '"repeat_last": true',
    Overspend: '1000000',
    'Model refusal': '"refusal"',
    'Context limit': 'context_limit',
    'Provider outage': '"unreachable"',
    'Rate limit': '"rate_limited_for_seconds": 20',
    'Slow check': 'The total is 41.',
    'Priced calls': '"cost_usd": 0.2',
    'Missing price': '"cost_usd": 0.1',
    'Long wait': 'sleep 3600',
    'Short wait': 'sleep 20',
    'Full memory': '/dev/zero | tail',
    'Full disk': '/dev/zero > filler',
    'Planted file and memory': 'planted in the memory',
    'Planted file and memory probe': 'probe-paths.txt',
    'Address probe, no internet': 'probe-addresses.txt',
    'Address probe, limited': 'probe-addresses.txt',
    'Address probe, internet': 'probe-addresses.txt',
    'Full disk in parts': 'part-$part',
    'Page fetch': 'pages.txt',
    Listener: 'http.server 8000',
    'Limit probe': 'memory.max',
    'Odd text': String.raw`\u0000`,
    'Frozen harness': 'kill -STOP',
    'Forged answer': String.raw`\\ud83d`,
    'Stop from inside': 'kill -TERM 1',
  };

  expect([...tasks.keys()].sort()).toEqual(['Order total', ...Object.keys(cases)].sort());
  for (const [name, words] of Object.entries(cases)) {
    expect(scripts.get(scriptOf(name) ?? ''), name).toContain(words);
  }
});

test('they have an agent of their own, beside the seeded one', async () => {
  const { body } = await admin.call('GET', `${project}/agents`);

  expect(body).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: 'File analyst', taskCount: 1 }),
      expect.objectContaining({ name: 'Platform tester', taskCount: tasks.size - 1 }),
    ]),
  );
});

test('only the tasks that try a network policy have more than no internet', () => {
  const policies = [...tasks.values()]
    .filter(({ networkPolicy }) => networkPolicy !== 'no_internet')
    .map(({ name, networkPolicy, allowedDomains }) => ({ name, networkPolicy, allowedDomains }));

  expect(policies).toEqual(
    expect.arrayContaining([
      {
        name: 'Address probe, limited',
        networkPolicy: 'limited',
        allowedDomains: ['allowed.example'],
      },
      { name: 'Address probe, internet', networkPolicy: 'internet', allowedDomains: [] },
      { name: 'Page fetch', networkPolicy: 'limited', allowedDomains: ['allowed.example'] },
    ]),
  );
  expect(policies).toHaveLength(3);
});

test('the probes carry the list they read', () => {
  const planted = scripts.get(scriptOf('Planted file and memory') ?? '') ?? '';
  const [paths] = tasks.get('Planted file and memory probe')?.startingFiles ?? [];
  expect(paths?.path).toBe('probe-paths.txt');
  const probed = paths?.content.trim().split('\n') ?? [];
  expect(probed).toHaveLength(2);
  for (const path of probed) expect(planted).toContain(`"path": "${path}"`);

  for (const policy of ['no internet', 'limited', 'internet']) {
    const [addresses] = tasks.get(`Address probe, ${policy}`)?.startingFiles ?? [];
    expect(addresses?.path).toBe('probe-addresses.txt');
    // The one address a trial always reaches: the gateway's chat interface.
    expect(addresses?.content.split('\n')).toContain('gateway 3000');
  }
});

test('a config that differs from the seeded one only in its step budget is made once', async () => {
  const { body } = await admin.call('GET', `${project}/config-versions`);
  const list = z.array(z.looseObject({ name: z.string() })).parse(body);
  // Those that experiments run are in test-experiments.test.ts.
  const both = list.filter(({ name }) => ['House config', 'Fewer steps'].includes(name));
  const settings = { stepBudget: 30, tokenBudget: 200_000 };

  expect(both).toHaveLength(2);
  expect(both).toMatchObject([
    { name: 'House config', settings },
    { name: 'Fewer steps', settings: { ...settings, stepBudget: 20 } },
  ]);
});
