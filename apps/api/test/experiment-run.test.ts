import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import {
  experimentTrialsSchema,
  type ExperimentAnswer,
} from '../src/experiments/experiment.schema.js';
import type { TrialAnswer } from '../src/trials/trial.schema.js';
import { makeDraft, readExperiment, type NamedPlan } from './experiment-drafts.js';
import { fourAttempts, lastAttempt, oneAttempt, outcome } from './trial-answers.js';
import { WholePlatform } from './whole-platform.js';

/** Fewer than a round of these experiments holds trials, so that some always have to wait. */
const PLACES = 3;

let platform: WholePlatform;

beforeAll(async () => {
  platform = await WholePlatform.start({
    CONCURRENT_TRIALS: String(PLACES),
    // The gateway's tries at a provider that is away are its own tests' business.
    RETRY_WAIT_SECONDS: '0.1',
  });
});

afterAll(async () => {
  try {
    await platform.waitUntilClean();
  } finally {
    await platform.stop();
  }
});

const listSchema = z.array(z.object({ id: z.string(), name: z.string(), state: z.string() }));

async function stateInList(address: string): Promise<string | undefined> {
  const { body } = await platform.admin.call(
    'GET',
    `/api/projects/${platform.project}/experiments`,
  );
  return listSchema.parse(body).find(({ id }) => address.endsWith(id))?.state;
}

async function start(plan: NamedPlan, seed?: number): Promise<string> {
  const address = await makeDraft(platform.admin, platform.project, plan);
  const answer = await platform.admin.call('POST', `${address}/start`, { seed });
  expect(answer).toMatchObject({ status: 202, body: { state: 'running' } });
  return address;
}

/** Follows an experiment until it is no longer Running, and gives every reading of it on the way. */
async function follow(address: string, look: () => Promise<void> = async () => {}) {
  const readings: ExperimentAnswer[] = [];
  const deadline = Date.now() + 170_000;
  for (;;) {
    const experiment = await readExperiment(platform.admin, address);
    readings.push(experiment);
    if (experiment.state !== 'running') return readings;
    if (Date.now() > deadline) {
      const log = await platform.compose('logs', '--tail', '40', 'orchestrator');
      throw new Error(`Still running: ${JSON.stringify(experiment.lock)}\n${log}`);
    }
    await look();
  }
}

/** Every trial of an experiment as its own route gives it, in the run order. */
async function readTrials(address: string): Promise<TrialAnswer[]> {
  const { body } = await platform.admin.call('GET', `${address}/trials`);
  const trials: TrialAnswer[] = [];
  for (const { id } of experimentTrialsSchema.parse(body))
    trials.push(await platform.readTrial(id));
  return trials;
}

test('an experiment of two configs runs to Completed in its run order, within the places there are', async () => {
  const address = await start({
    main: ['Recall 01, second model only', 'Recall 11, both models'],
    other: ['Report 12, neither model'],
    trialsPerTask: { main: 3, other: 2 },
  });
  expect(await stateInList(address)).toBe('running');

  let mostContainers = 0;
  let alone: string | undefined;
  const readings = await follow(address, async () => {
    mostContainers = Math.max(mostContainers, (await platform.trialContainers()).length);
    // One started from a task's page, while the experiment runs.
    alone ??= await platform.startTrial('Recall 11, both models');
  });

  // 2 configs x (2 main tasks x 3 trials + 1 other task x 2 trials) = 16.
  for (const { lock } of readings) {
    const { finished = 0, running = 0, waiting = 0, notScored = 0 } = lock?.trials ?? {};
    expect(finished + running + waiting + notScored).toBe(16);
    expect(running).toBeLessThanOrEqual(PLACES);
  }
  expect(Math.max(...readings.map(({ lock }) => lock?.trials.running ?? 0))).toBeGreaterThan(1);
  expect(mostContainers).toBeGreaterThan(1);
  expect(mostContainers).toBeLessThanOrEqual(PLACES);
  // Nothing in an answer about a running experiment is about results, but for what is not scored.
  expect(Object.keys(readings[0]?.lock ?? {}).sort()).toEqual([
    'at',
    'plannedComparisons',
    'runs',
    'seed',
    'trials',
  ]);

  expect(readings.at(-1)).toMatchObject({
    state: 'completed',
    lock: { trials: { finished: 16, running: 0, waiting: 0, notScored: 0 } },
  });
  expect(await stateInList(address)).toBe('completed');

  // The pattern of test-experiments.ts: the first model fails Recall 01 and the second passes it,
  // both pass Recall 11 and neither passes Report 12.
  const trials = await readTrials(address);
  const results = trials.map(({ config, task, result, attempts }) => ({
    of: `${config.name}: ${task.name}`,
    result,
    attempts: attempts.length,
  }));
  const times = (count: number, of: string, result: string) =>
    Array.from({ length: count }, () => ({ of, result, attempts: 1 }));
  const byName = (a: { of: string }, b: { of: string }) => a.of.localeCompare(b.of);
  expect(results.sort(byName)).toEqual(
    [
      ...times(3, 'House config: Recall 01, second model only', 'failed_wrong_result'),
      ...times(3, 'Second model: Recall 01, second model only', 'passed'),
      ...times(3, 'House config: Recall 11, both models', 'passed'),
      ...times(3, 'Second model: Recall 11, both models', 'passed'),
      ...times(2, 'House config: Report 12, neither model', 'failed_wrong_result'),
      ...times(2, 'Second model: Report 12, neither model', 'failed_wrong_result'),
    ].sort(byName),
  );

  // Trials that wait together start within a moment of each other, but none starts so early that
  // more than the places there are came before their turn.
  const starts = trials.map(({ attempts }) => Date.parse(attempts[0]?.startedAt ?? ''));
  starts.forEach((started, at) => {
    const laterInOrderButEarlier = starts.slice(at + 1).filter((later) => later < started);
    expect(laterInOrderButEarlier.length, `place ${String(at + 1)}`).toBeLessThan(PLACES);
  });

  // The one from the task's page ran too, and is in no experiment.
  const single = await platform.waitForEnd(alone ?? '');
  expect(single).toMatchObject({ result: 'passed', run: null });
  expect(trials.map(({ id }) => id)).not.toContain(single.id);
});

test('a Not scored result is tried again up to the retries of the terms, and a failure is not', async () => {
  const address = await start({
    main: ['Provider outage'],
    other: ['Harness crash'],
    compared: ['Second build'],
  });
  const readings = await follow(address);

  expect(readings.at(-1)).toMatchObject({
    state: 'completed',
    lock: { trials: { finished: 2, running: 0, waiting: 0, notScored: 2 } },
  });
  const trials = await readTrials(address);
  const of = (name: string) => trials.filter(({ task }) => task.name === name).map(outcome);
  const faulty = fourAttempts('not_scored_provider_fault');
  expect(of('Provider outage')).toEqual([faulty, faulty]);
  expect(of('Harness crash')).toMatchObject([
    { result: 'failed_harness_crash', attempts: [{ number: 1 }] },
    { result: 'failed_harness_crash', attempts: [{ number: 1 }] },
  ]);
  for (const { attempts } of trials) {
    const starts = attempts.map(({ startedAt }) => Date.parse(startedAt ?? ''));
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(starts).not.toContain(NaN);
  }
});

/** When a trial's last attempt started and when its trace ends. */
function timesOf(trial: TrialAnswer): { from: number; to: number } {
  const { startedAt, trace } = lastAttempt(trial);
  return { from: Date.parse(startedAt ?? ''), to: Date.parse(trace.at(-1)?.time ?? '') };
}

test("trials run under the experiment's terms, and one that breaks its container stops no other", async () => {
  // The platform's defaults are 10 minutes and 4 GB, under which neither would happen.
  const execution = { timeLimitMinutes: 0.2, memoryGb: 0.4 };
  const address = await start({
    main: ['Full memory'],
    other: ['Long wait'],
    compared: ['Second build'],
    execution,
  });
  expect((await follow(address)).at(-1)).toMatchObject({
    state: 'completed',
    lock: { trials: { finished: 4, notScored: 0 } },
  });

  const trials = await readTrials(address);
  for (const { terms } of trials) expect(terms).toMatchObject(execution);
  const of = (name: string) => trials.filter(({ task }) => task.name === name);
  const broke = oneAttempt('fault', 'failed_broke_container');
  const outOfTime = oneAttempt('graded', 'failed_out_of_budget');
  expect(of('Full memory').map(outcome)).toEqual([broke, broke]);
  expect(of('Long wait').map(outcome)).toEqual([outOfTime, outOfTime]);
  for (const trial of of('Full memory')) expect(lastAttempt(trial).reason).toContain('memory');
  for (const trial of of('Long wait')) {
    expect(lastAttempt(trial).trace).toContainEqual(
      expect.objectContaining({ type: 'limit_reached', limit: 'time', value: 12 }),
    );
  }
  // At least one was running when the other's container broke, and went on.
  const broken = of('Full memory').map((trial) => timesOf(trial).to);
  const wentOn = of('Long wait')
    .map(timesOf)
    .filter(({ from, to }) => broken.some((at) => from < at && at < to));
  expect(wentOn).not.toEqual([]);
});

test('an experiment keeps to its own concurrent trials, which can change while it runs', async () => {
  const address = await start({
    main: ['Recall 11, both models'],
    trialsPerTask: { main: 6, other: 1 },
    execution: { concurrentTrials: 1 },
  });

  let changedAt: number | undefined;
  const readings = await follow(address, async () => {
    const { finished = 0 } = (await readExperiment(platform.admin, address)).lock?.trials ?? {};
    if (changedAt !== undefined || finished < 3) return;
    const body = { concurrentTrials: 3 };
    const answer = await platform.admin.call('PUT', `${address}/concurrent-trials`, body);
    expect(answer.status).toBe(200);
    changedAt = Date.now();
    // An experiment that runs keeps what it has when the limit falls below it.
    await platform.setLimits({ concurrentTrials: 1 });
  });
  await platform.setLimits({ concurrentTrials: 8 });

  expect(readings.at(-1)).toMatchObject({ state: 'completed', lock: { trials: { finished: 12 } } });
  const times = (await readTrials(address)).map(timesOf);
  const together = ({ from }: { from: number }) =>
    times.filter((other) => other.from <= from && from < other.to).length;
  const [before, after] = [
    times.filter(({ from }) => from < (changedAt ?? 0)),
    times.filter(({ from }) => from >= (changedAt ?? 0)),
  ];
  expect(before.length).toBeGreaterThan(2);
  expect(Math.max(...before.map(together))).toBe(1);
  expect(Math.max(...after.map(together))).toBe(3);
});
