import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { experimentTrialsSchema } from '../src/experiments/experiment.schema.js';
import { runEventsSchema } from '../src/experiments/run-event.schema.js';
import { trialSchema } from '../src/trials/trial.schema.js';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { newPassword, Platform, usePasswordLink, Visitor } from './platform.js';

const testPassword = newPassword();

/** There is no orchestrator here, so no trial starts and what is controlled stays as it was left. */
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
  const { body } = await engineer.call('GET', '/api/session');
  const { projects } = z.object({ projects: z.array(z.object({ id: z.string() })) }).parse(body);
  project = projects[0]?.id ?? '';
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

/** An experiment of the engineer with two trials, both waiting. */
async function startExperiment(): Promise<string> {
  const address = await makeDraft(engineer, project, { main: ['Recall 01, second model only'] });
  expect((await engineer.call('POST', `${address}/start`)).status).toBe(202);
  return address;
}

test('a locked experiment has zero spend before its first model call', async () => {
  const address = await startExperiment();
  const report = await engineer.call('GET', `${address}/results/spend`);
  expect(report.status).toBe(200);
  expect(report.body).toMatchObject({
    agents: { actualUsd: 0 },
    retries: { actualUsd: 0 },
    total: { actualUsd: 0, incomplete: false },
  });
});

test('the owner pauses an experiment, and it says who paused it and when', async () => {
  const address = await startExperiment();
  const before = Date.now();

  expect(await engineer.call('POST', `${address}/pause`)).toMatchObject({
    status: 200,
    body: { state: 'paused', pause: { by: 'Engineer', reason: 'paused by hand' } },
  });
  const { state, pause } = await readExperiment(secondEngineer, address);
  expect(state).toBe('paused');
  const list = await secondEngineer.call(
    'GET',
    `/api/projects/${project}/experiments?status=paused`,
  );
  expect(list.body).toMatchObject([{ state: 'paused', verdicts: [], endedAt: null }]);
  expect(list.body).not.toHaveProperty('[0].passRate');
  expect(Date.parse(pause?.at ?? '')).toBeGreaterThanOrEqual(before);
});

async function readEvents(address: string) {
  const { status, body } = await secondEngineer.call('GET', `${address}/run-events`);
  expect(status).toBe(200);
  return runEventsSchema.parse(body);
}

test('an admin resumes it, and each change is a run event', async () => {
  const address = await startExperiment();
  expect(await readEvents(address)).toMatchObject([{ type: 'started', by: 'Engineer' }]);
  await engineer.call('POST', `${address}/pause`);

  expect(await admin.call('POST', `${address}/resume`)).toMatchObject({
    status: 200,
    body: { state: 'running', pause: null },
  });
  expect(await readEvents(address)).toMatchObject([
    { type: 'started' },
    { type: 'paused', by: 'Engineer', reason: 'paused by hand' },
    { type: 'resumed', by: 'Mara', proxyLinkAwayMs: null },
  ]);
});

test('a cancelled experiment has no trial left to run, and no trial of it has a result', async () => {
  const address = await startExperiment();
  // Also one that is paused.
  await engineer.call('POST', `${address}/pause`);

  expect(await engineer.call('POST', `${address}/cancel`)).toMatchObject({
    status: 200,
    body: {
      state: 'cancelled',
      pause: null,
      lock: { trials: { finished: 0, running: 0, waiting: 0, notScored: 0, cancelled: 2 } },
    },
  });
  expect((await readEvents(address)).at(-1)).toMatchObject({ type: 'cancelled', by: 'Engineer' });
  const trials = experimentTrialsSchema.parse(
    (await engineer.call('GET', `${address}/trials`)).body,
  );
  expect(trials.map(({ state }) => state)).toEqual(['cancelled', 'cancelled']);
  const trialAddress = `/api/projects/${project}/trials/${trials[0]?.id ?? ''}`;
  const trial = trialSchema.parse((await engineer.call('GET', trialAddress)).body);
  expect(trial).toMatchObject({ state: 'cancelled', result: null, attempts: [] });
  // Nothing about it changes any more, so the stream ends by itself.
  const progress = [];
  for await (const { data } of engineer.follow(`${trialAddress}/progress`)) progress.push(data);
  expect(progress).toEqual([{ state: 'cancelled', result: null, attempt: null, traceEvents: 0 }]);
});

test('concurrent trials start at the default and change while it runs or is paused', async () => {
  const address = await startExperiment();
  const change = async (concurrentTrials: unknown) =>
    engineer.call('PUT', `${address}/concurrent-trials`, { concurrentTrials });
  // The Settings sheet.
  expect((await readExperiment(engineer, address)).concurrentTrials).toBe(4);

  expect(await change(2)).toMatchObject({ status: 200, body: { concurrentTrials: 2 } });
  await engineer.call('POST', `${address}/pause`);
  expect(await change(8)).toMatchObject({ status: 200, body: { concurrentTrials: 8 } });
  // The same again is no change.
  await change(8);
  expect(await readEvents(address)).toMatchObject([
    { type: 'started' },
    { type: 'concurrent_trials_changed', by: 'Engineer', from: 4, to: 2 },
    { type: 'paused' },
    { type: 'concurrent_trials_changed', by: 'Engineer', from: 2, to: 8 },
  ]);

  for (const wrong of [0, -1, 1.5, '3', null, undefined]) {
    expect(await change(wrong), String(wrong)).toMatchObject({
      status: 400,
      body: { message: ['concurrentTrials: Concurrent trials is a whole number of 1 or more'] },
    });
  }
  expect(await change(9)).toMatchObject({
    status: 409,
    body: { message: 'Concurrent trials: 9 asked for, at most 8, set by the platform.' },
  });
  expect((await readExperiment(engineer, address)).concurrentTrials).toBe(8);
});

const controls = [
  ['POST', 'pause', undefined, 'paused'],
  ['POST', 'resume', undefined, 'resumed'],
  ['POST', 'cancel', undefined, 'cancelled'],
  ['PUT', 'spending-cap', { unit: 'tokens', amount: 2_000_000 }, 'changed'],
  ['PUT', 'concurrent-trials', { concurrentTrials: 3 }, 'changed'],
] as const;

test('only the owner or an admin controls an experiment', async () => {
  const address = await startExperiment();
  const before = await readExperiment(engineer, address);

  for (const [method, control, body] of controls) {
    expect(await secondEngineer.call(method, `${address}/${control}`, body), control).toMatchObject(
      {
        status: 403,
        body: {
          permission: 'experiment.control',
          message: 'Only the owner or an admin can do this.',
        },
      },
    );
  }
  expect(await readExperiment(engineer, address)).toEqual(before);
});

test('a control that the state does not allow is refused with the reason', async () => {
  const draft = await makeDraft(engineer, project, { main: ['Recall 01, second model only'] });
  const running = await startExperiment();
  const paused = await startExperiment();
  await engineer.call('POST', `${paused}/pause`);
  const cancelled = await startExperiment();
  await engineer.call('POST', `${cancelled}/cancel`);

  const refuse = async (address: string, inWords: string, names: string[]) => {
    const before = await readExperiment(engineer, address);
    const tried = controls.filter(([, name]) => names.includes(name));
    expect(tried).toHaveLength(names.length);
    for (const [method, name, body, verb] of tried) {
      expect(await engineer.call(method, `${address}/${name}`, body), name).toMatchObject({
        status: 409,
        body: { message: `The experiment ${inWords}, so it cannot be ${verb}.` },
      });
    }
    expect(await readExperiment(engineer, address)).toEqual(before);
  };
  const all = controls.map(([, name]) => name);
  await refuse(draft, 'has not started', all);
  await refuse(running, 'is running', ['resume']);
  await refuse(paused, 'is paused', ['pause']);
  await refuse(cancelled, 'was cancelled', all);
});

test('only a higher cap in the same unit is accepted and raising it preserves a manual pause', async () => {
  const address = await startExperiment();
  const change = async (who: Visitor, amount: number, unit = 'tokens') =>
    who.call('PUT', address + '/spending-cap', { unit, amount });
  await engineer.call('POST', address + '/pause');
  expect((await change(engineer, 900000)).status).toBe(409);
  expect((await change(admin, 2000000, 'usd')).status).toBe(409);
  expect(await change(admin, 2000000)).toMatchObject({
    status: 200,
    body: {
      state: 'paused',
      budget: { cap: { unit: 'tokens', amount: 2000000 }, tokens: 0, costUsd: 0, shareUsed: 0 },
      plan: { execution: { spendingCap: { unit: 'tokens', amount: 2000000 } } },
    },
  });
  expect((await readEvents(address)).at(-1)).toMatchObject({
    type: 'spending_cap_changed',
    by: 'Mara',
    from: { unit: 'tokens', amount: 1000000 },
    to: { unit: 'tokens', amount: 2000000 },
  });
  expect((await change(engineer, 3000000)).status).toBe(200);
});

test('a copy and a saved setup carry the cap and concurrency in use', async () => {
  const address = await startExperiment();
  const execution = { spendingCap: { unit: 'tokens', amount: 2000000 }, concurrentTrials: 2 };
  expect(
    (await engineer.call('PUT', address + '/spending-cap', execution.spendingCap)).status,
  ).toBe(200);
  expect(
    (await engineer.call('PUT', address + '/concurrent-trials', { concurrentTrials: 2 })).status,
  ).toBe(200);
  const { id, review } = await readExperiment(engineer, address);
  expect(review.settings.concurrentTrials.value).toBe(2);
  expect((await engineer.call('GET', address + '/repeat-preview')).body).toMatchObject({
    plan: { execution },
  });
  const preview = await engineer.call('GET', address + '/copy-preview');
  expect(preview.body).toMatchObject({ plan: { execution, hypothesis: '' } });
  const copy = await engineer.call('POST', address + '/copies', {});
  const made = z.object({ id: z.guid() }).parse(copy.body);
  expect(
    (await readExperiment(engineer, '/api/projects/' + project + '/experiments/' + made.id)).plan,
  ).toMatchObject({ execution, hypothesis: '' });
  const setup = await engineer.call('POST', '/api/projects/' + project + '/saved-setups', {
    name: 'Revised',
    experimentId: id,
  });
  expect(setup.body).toMatchObject({ plan: { execution } });
});
