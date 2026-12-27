import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { sessionSchema } from '../src/accounts/account.schema.js';
import { madeExperimentSchema } from '../src/experiments/experiment.schema.js';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { newPassword, Platform, usePasswordLink, Visitor } from './platform.js';

const testPassword = newPassword();

/** There is no orchestrator here, so what is started keeps running. */
let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;
let engineer: Visitor;
let secondEngineer: Visitor;
let project: string;

beforeAll(async () => {
  platform = await Platform.start({ TEST_ACCOUNTS_PASSWORD: testPassword, TEST_TASKS: '1' });
  const started = await platform.startApi();
  ({ app } = started);
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  engineer = new Visitor(started.origin);
  await engineer.signIn('engineer@test.example', testPassword);
  secondEngineer = new Visitor(started.origin);
  await secondEngineer.signIn('second-engineer@test.example', testPassword);
  project = await projectNamed('Sample project');
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

async function projectNamed(name: string): Promise<string> {
  const { projects } = sessionSchema.parse((await admin.call('GET', '/api/session')).body);
  return projects.find((found) => found.name === name)?.id ?? '';
}

const plan = {
  main: ['Recall 01, second model only', 'Recall 11, both models'],
  other: ['Report 12, neither model'],
  trialsPerTask: { main: 3, other: 2 },
};

/** Copies an experiment and returns the address of the copy. */
async function copy(who: Visitor, source: string, body?: object): Promise<string> {
  const answer = await who.call('POST', `${source}/copies`, body);
  expect(answer).toMatchObject({ status: 201 });
  return `/api/projects/${project}/experiments/${madeExperimentSchema.parse(answer.body).id}`;
}

test('a copy is a draft of whoever made it, with the plan but not the hypothesis', async () => {
  const draft = await makeDraft(engineer, project, plan, 'Memory pilot');
  const running = await makeDraft(engineer, project, plan, 'Memory pilot');
  expect((await engineer.call('POST', `${running}/start`)).status).toBe(202);

  for (const address of [draft, running]) {
    const source = await readExperiment(engineer, address);
    expect(source.plan.hypothesis).not.toBe('');
    expect(source.copiedFrom).toBeNull();

    const copied = await readExperiment(engineer, await copy(secondEngineer, address));

    expect(copied).toMatchObject({
      name: 'Copy of Memory pilot',
      state: 'draft',
      owner: { name: 'Second engineer' },
      // No runs, trials or anything else that a start makes.
      lock: null,
      copiedFrom: { id: source.id, name: 'Memory pilot' },
    });
    expect(copied.plan).toEqual({ ...source.plan, hypothesis: '' });
    expect(await readExperiment(engineer, address)).toEqual(source);
  }
});

/** The contracts' first valid example of a type. */
function exampleOf(type: string): unknown {
  const examples = resolve(import.meta.dirname, '../../../packages/contracts/examples');
  const file: unknown = JSON.parse(readFileSync(resolve(examples, `${type}.json`), 'utf8'));
  const { valid } = z.object({ valid: z.record(z.string(), z.unknown()) }).parse(file);
  return Object.values(valid)[0];
}

const isPart = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Where two plans hold the same, part by part. */
function sameParts(one: Record<string, unknown>, other: Record<string, unknown>): string[] {
  return Object.entries(one).flatMap(([name, value]) => {
    const beside = other[name];
    if (isPart(value) && isPart(beside)) {
      return sameParts(value, beside).map((part) => `${name}.${part}`);
    }
    return JSON.stringify(value) === JSON.stringify(beside) ? [name] : [];
  });
}

test('every part of a plan that can be set is copied', async () => {
  const experiments = `/api/projects/${project}/experiments`;
  const made = await engineer.call('POST', experiments, { name: 'Untouched' });
  const { id } = madeExperimentSchema.parse(made.body);
  const untouched = await readExperiment(engineer, `${experiments}/${id}`);
  const source = await makeDraft(engineer, project, plan, 'Tuned');
  const planned = await readExperiment(engineer, source);
  const tuned = {
    ...planned.plan,
    analysis: {
      confidenceLevel: 90,
      minimumDifference: 3,
      maximumUnscored: 10,
      groupBy: 'measure',
    },
    sampleSize: {
      request: exampleOf('SampleSizeRequest'),
      result: exampleOf('SampleSizeResult'),
      reason: 'More trials save few tasks.',
    },
  };
  const saved = await engineer.call('PUT', source, { name: 'Tuned', plan: tuned });
  expect(saved).toMatchObject({ status: 200, body: { plan: tuned } });
  const changed = await readExperiment(engineer, source);
  // A setting that is added to the plan fails here until this test changes it too.
  expect(sameParts(untouched.plan, changed.plan)).toEqual([]);

  const copied = await readExperiment(engineer, await copy(engineer, source));

  expect(copied.plan).toEqual({ ...tuned, hypothesis: '' });
});

test('the name of a copy is cut where an experiment name must end', async () => {
  // 120 long, and the cut would fall in the middle of the last character.
  const longest = await makeDraft(
    engineer,
    project,
    plan,
    `${'x'.repeat(111)}\u{1f9ea}${'y'.repeat(7)}`,
  );

  const { name } = await readExperiment(engineer, await copy(engineer, longest));

  expect(name).toBe(`Copy of ${'x'.repeat(111)}`);
});

test('an experiment that is not in the project is not copied', async () => {
  const other = await projectNamed('Other project');
  const elsewhere = await admin.call('POST', `/api/projects/${other}/experiments`, {
    name: 'Else',
  });
  const { id: elsewhereId } = madeExperimentSchema.parse(elsewhere.body);

  for (const id of [elsewhereId, 'not-an-id', '00000000-0000-7000-8000-000000000000']) {
    const copies = `/api/projects/${project}/experiments/${id}/copies`;
    expect((await engineer.call('POST', copies)).status, id).toBe(404);
  }
  const theirs = `/api/projects/${other}/experiments/${elsewhereId}/copies`;
  expect(await engineer.call('POST', theirs)).toMatchObject({
    status: 403,
    body: { permission: 'experiment.view' },
  });
});
