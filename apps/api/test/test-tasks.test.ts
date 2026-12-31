import {
  harnessConfigVersionSchema,
  modelConfigVersionSchema,
} from '../src/configs/config.schema.js';
import { readFirstHarness } from '../src/setup/harness-folder.js';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { harnessesFolder, startApi, type StartedApi } from './platform.js';

const taskSchema = z.object({
  name: z.string(),
  steps: z.tuple([z.object({ prompt: z.string(), checks: z.array(z.unknown()).nonempty() })]),
  startingFiles: z.array(z.object({ path: z.string(), content: z.string() })),
  networkPolicy: z.string(),
  allowedDomains: z.array(z.string()),
});

const listedSchema = z.array(
  z.object({
    versionId: z.string(),
    name: z.string(),
    taskSetName: z.literal('Project tasks'),
    tags: z.object({ focus: z.string(), measures: z.string() }),
  }),
);
/** The tasks that experiments run. */
const experimentFocuses = ['Customer memory', 'Code reports'];

let api: StartedApi;
let listed: z.infer<typeof listedSchema>;
/** Every other task, by name. */
let tasks: Map<string, z.infer<typeof taskSchema>>;

beforeAll(async () => {
  // The setting is off on the first start, and on from the second.
  api = await startApi();
  await api.platform.setUp({ env: { TEST_TASKS: '1' } });
  await api.platform.setUp({ env: { TEST_TASKS: '1' } });
  listed = listedSchema.parse(await read('tasks'));
  tasks = await readTasks();
});

afterAll(() => api.stop());

function read(path: string): Promise<unknown> {
  return api.admin.read('GET', `/api/projects/${api.projectId}/${path}`);
}

async function readTasks() {
  const others = listed.filter(({ tags }) =>
    ['File analysis', 'Platform tests'].includes(tags.focus),
  );
  const versions = await Promise.all(
    others.map(async ({ versionId }) => taskSchema.parse(await read(`task-versions/${versionId}`))),
  );
  expect(new Set(versions.map(({ name }) => name)).size).toBe(versions.length);
  return new Map(versions.map((version) => [version.name, version]));
}

/** The script a prompt picks: the marker's format is in apps/canned-model/README.md. */
function scriptOf(name: string): string | undefined {
  return /\[canned-model: ([^\]]+)\]/.exec(tasks.get(name)?.steps[0].prompt ?? '')?.[1];
}

/** Every script the canned model loads in Compose, by name, as text. */
const scripts = new Map(
  globSync(['apps/canned-model/scripts/*.json', 'eval/harnesses/*/scripts/*.json'], {
    cwd: resolve(import.meta.dirname, '../../..'),
  }).map((file) => [
    basename(file, '.json'),
    readFileSync(resolve(import.meta.dirname, '../../..', file), 'utf8'),
  ]),
);

test('each case a later test needs is an ordinary task whose prompt picks its script', () => {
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
    'Full memory': '/dev/zero | (echo 1000 > /proc/self/oom_score_adj; exec tail)',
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

test('a harness config that differs from the seeded one only in its step budget is made once', async () => {
  const list = harnessConfigVersionSchema.array().parse(await read('harness-config-versions'));
  const named = (name: string) => list.filter((config) => config.name === name);
  const [house] = named('House harness');
  if (!house) throw new Error('Missing House harness');

  expect(house.settings).toMatchObject({ stepBudget: 30, tokenBudget: 200_000 });
  expect(named('Fewer steps')).toMatchObject([
    { harnessBuildId: house.harnessBuildId, settings: { ...house.settings, stepBudget: 20 } },
  ]);
});

test('the tests have two model configs and two builds of one harness, alike in everything else', async () => {
  const named = <T extends { name: string }>(configs: T[], ...names: string[]) =>
    names.map((name) => {
      const [config, ...others] = configs.filter((one) => one.name === name);
      if (!config || others.length) throw new Error('Expected one ' + name);
      return config;
    });
  const models = modelConfigVersionSchema.array().parse(await read('model-configs'));
  const [house, second] = named(models, 'House model', 'Second model');
  expect(house).toMatchObject({ number: 1, model: 'gpt-6-luna' });
  expect(second).toMatchObject({ number: 1, model: 'mistral-5-nano', settings: house?.settings });

  const harnesses = harnessConfigVersionSchema.array().parse(await read('harness-configs'));
  const [first, other] = named(harnesses, 'House harness', 'Second build');
  const { name, version, other_versions } = readFirstHarness(harnessesFolder).manifest;
  expect(other_versions?.[0]).toBeTruthy();
  expect(first).toMatchObject({ number: 1, harness: { name, version } });
  expect(other).toMatchObject({
    number: 1,
    harness: { name, version: other_versions?.[0] },
    settings: first?.settings,
  });
});

test('each focus has 12 tasks and the customer tasks all measure memory', () => {
  const measuredBy = (focus: string) =>
    listed.filter((task) => task.tags.focus === focus).map(({ tags }) => tags.measures);

  expect(measuredBy('Customer memory')).toEqual(Array(12).fill('memory'));
  expect(measuredBy('Code reports').sort()).toEqual([
    ...Array<string>(8).fill('control'),
    ...Array<string>(4).fill('skill'),
  ]);
});

test('the name of each task says on which model it passes, and its question picks that script', async () => {
  const numbered = (word: string, from: number, to: number, on: string, script: string) =>
    Array.from({ length: to - from + 1 }, (_, index) => {
      const number = String(from + index).padStart(2, '0');
      return [`${word} ${number}, ${on}`, script];
    });
  const ofExperiments = listed.filter(({ tags }) => experimentFocuses.includes(tags.focus));
  const picked = await Promise.all(
    ofExperiments.map(async ({ name, versionId }) => {
      const { question } = z
        .object({ question: z.string() })
        .parse(await read(`task-versions/${versionId}`));
      return [name, /\[canned-model: ([^\]]+)\]/.exec(question)?.[1] ?? ''];
    }),
  );

  // Trials of one task of each kind show what its script leads to, in orchestrator.test.ts.
  expect(picked.sort()).toEqual([
    ...numbered('Recall', 1, 10, 'second model only', 'second-model-only'),
    ...numbered('Recall', 11, 12, 'both models', 'default'),
    ...numbered('Report', 1, 10, 'both models', 'default'),
    ...numbered('Report', 11, 11, 'first model only', 'first-model-only'),
    ...numbered('Report', 12, 12, 'neither model', 'wrong-answer'),
  ]);
  const folder = resolve(import.meta.dirname, '../../canned-model/scripts');
  for (const [, script = ''] of picked) {
    expect(existsSync(resolve(folder, `${script}.json`)), script).toBe(true);
  }
});
