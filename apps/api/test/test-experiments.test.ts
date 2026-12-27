import { readFirstHarness } from '../src/setup/harness-folder.js';
import { harnessesFolder } from './platform.js';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { newPassword, Platform, usePasswordLink, Visitor } from './platform.js';

const configSchema = z.object({
  versionId: z.string(),
  name: z.string(),
  number: z.number(),
  harness: z.object({ name: z.string(), version: z.string() }),
  model: z.string(),
});
const taskSchema = z.object({
  versionId: z.string(),
  name: z.string(),
  agent: z.object({ name: z.string() }),
  tags: z.object({ focus: z.string(), measures: z.string() }),
});

const anyId: unknown = expect.any(String);
let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;
let project: string;

beforeAll(async () => {
  platform = await Platform.start();
  const started = await platform.startApi();
  ({ app } = started);
  admin = new Visitor(started.origin);
  // The setting is off on the first start, and on from the second.
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  await platform.setUp({ env: { TEST_TASKS: '1' } });
  await platform.setUp({ env: { TEST_TASKS: '1' } });
  const { body } = await admin.call('GET', '/api/session');
  const { projects } = z.object({ projects: z.array(z.object({ id: z.string() })) }).parse(body);
  project = `/api/projects/${projects[0]?.id ?? ''}`;
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

async function read(path: string): Promise<unknown> {
  return (await admin.call('GET', `${project}/${path}`)).body;
}

test('there is a config for each pair of two models and two builds of one harness', async () => {
  const configs = z
    .array(configSchema)
    .parse(await read('configs'))
    // The one that differs in a setting is in test-tasks.test.ts.
    .filter(({ name }) => name !== 'Fewer steps' && !name.startsWith('Script '));
  const [house] = configs;
  if (!house) throw new Error('The project has no config');
  const { name: harness, version: build } = house.harness;
  const secondBuild = readFirstHarness(harnessesFolder).manifest.other_versions?.[0];
  expect(secondBuild).toBeTruthy();

  // The seeded one stays the first, so it stays the one a trial starts on.
  expect(house.name).toBe('House config');
  const what = configs.map(({ name, number, harness, model }) => ({
    name,
    number,
    harness,
    model,
  }));
  expect(what).toHaveLength(4);
  expect(what).toEqual(
    expect.arrayContaining([
      {
        name: 'House config',
        number: 1,
        harness: { name: harness, version: build },
        model: 'deepseek-v4-pro',
      },
      {
        name: 'Second model',
        number: 1,
        harness: { name: harness, version: build },
        model: 'qwen4-max',
      },
      {
        name: 'Second build',
        number: 1,
        harness: { name: harness, version: secondBuild },
        model: 'deepseek-v4-pro',
      },
      {
        name: 'Second model and build',
        number: 1,
        harness: { name: harness, version: secondBuild },
        model: 'qwen4-max',
      },
    ]),
  );

  // Nothing else differs, so a comparison is about the model or the build alone.
  const settingsSchema = z.object({ settings: z.record(z.string(), z.unknown()) });
  for (const { versionId, name } of configs) {
    const version = settingsSchema.parse(await read(`config-versions/${versionId}`));
    expect(version.settings, name).toEqual({
      temperature: null,
      thinkingEffort: null,
      maxOutputTokens: null,
      stepBudget: 30,
      tokenBudget: 200_000,
      memoryMode: 'on',
      tools: null,
      skills: 'own_and_profile',
      profiles: {
        mode: 'each_agents_own',
        versions: Array.from({ length: 4 }, () => ({
          agentId: anyId,
          profileVersionId: anyId,
        })),
      },
    });
  }
});

test('two agents have 12 tasks each, and the 12 of one are memory tasks', async () => {
  const tasks = z.array(taskSchema).parse(await read('tasks'));
  const measuredBy = (agent: string) =>
    tasks.filter((task) => task.agent.name === agent).map(({ tags }) => tags.measures);

  expect(measuredBy('Shop assistant')).toEqual(Array(12).fill('memory'));
  expect(measuredBy('Code helper').sort()).toEqual([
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
  const tasks = z.array(taskSchema).parse(await read('tasks'));
  const ofExperiments = tasks.filter(({ agent }) =>
    ['Shop assistant', 'Code helper'].includes(agent.name),
  );
  const scripts = await Promise.all(
    ofExperiments.map(async ({ name, versionId }) => {
      const version = await read(`task-versions/${versionId}`);
      const { question } = z.object({ question: z.string() }).parse(version);
      return [name, /\[canned-model: ([^\]]+)\]/.exec(question)?.[1] ?? ''];
    }),
  );

  // Trials of one task of each kind show what its script leads to, in orchestrator.test.ts.
  expect(scripts.sort()).toEqual([
    ...numbered('Recall', 1, 10, 'second model only', 'second-model-only'),
    ...numbered('Recall', 11, 12, 'both models', 'default'),
    ...numbered('Report', 1, 10, 'both models', 'default'),
    ...numbered('Report', 11, 11, 'first model only', 'first-model-only'),
    ...numbered('Report', 12, 12, 'neither model', 'wrong-answer'),
  ]);
  const folder = resolve(import.meta.dirname, '../../canned-model/scripts');
  for (const [, script = ''] of scripts) {
    expect(existsSync(resolve(folder, `${script}.json`)), script).toBe(true);
  }
});
