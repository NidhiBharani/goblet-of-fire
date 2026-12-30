import { readFirstHarness } from '../src/setup/harness-folder.js';
import {
  harnessConfigVersionSchema,
  modelConfigVersionSchema,
} from '../src/configs/config.schema.js';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { harnessesFolder, newPassword, Platform, usePasswordLink, Visitor } from './platform.js';

const taskSchema = z.object({
  versionId: z.string(),
  name: z.string(),
  taskSetName: z.literal('Project tasks'),
  tags: z.object({ focus: z.string(), measures: z.string() }),
});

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

test('each focus has 12 tasks and the customer tasks all measure memory', async () => {
  const tasks = z.array(taskSchema).parse(await read('tasks'));
  const measuredBy = (focus: string) =>
    tasks.filter((task) => task.tags.focus === focus).map(({ tags }) => tags.measures);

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
  const tasks = z.array(taskSchema).parse(await read('tasks'));
  const ofExperiments = tasks.filter(({ tags }) =>
    ['Customer memory', 'Code reports'].includes(tags.focus),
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
