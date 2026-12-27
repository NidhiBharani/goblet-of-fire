import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { z } from 'zod';
import {
  experimentTrialsSchema,
  type ExperimentAnswer,
} from '../src/experiments/experiment.schema.js';
import { runEventsSchema, type RunEvent } from '../src/experiments/run-event.schema.js';
import type { TrialAnswer } from '../src/trials/trial.schema.js';
import { makeDraft, readExperiment, type NamedPlan } from './experiment-drafts.js';
import { fourAttempts, oneAttempt, outcome } from './trial-answers.js';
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

async function readEvents(address: string): Promise<RunEvent[]> {
  return runEventsSchema.parse((await platform.admin.call('GET', `${address}/events`)).body);
}

/** When the first attempt of each trial started, the earliest first. */
function startsOf(trials: TrialAnswer[]): number[] {
  return trials
    .map(({ attempts }) => Date.parse(attempts[0]?.startedAt ?? ''))
    .sort((a, b) => a - b);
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

  // A failure is no event: it would tell a result before every trial has one.
  const events = await readEvents(address);
  expect(events.at(0)).toMatchObject({ type: 'started', at: readings[0]?.lock?.at });
  expect(events.at(-1)).toMatchObject({ type: 'completed' });
  const ats = events.map(({ at }) => at);
  expect(ats).toEqual([...ats].sort());
  const reason = 'The model could not be reached, for a reason that is not in the request.';
  for (const configName of ['House config', 'Second build']) {
    const ofConfig = events.filter(
      (event) => 'trial' in event && event.trial.configName === configName,
    );
    const trial = { taskName: 'Provider outage', configName };
    expect(ofConfig).toMatchObject([
      { type: 'retried', reason, trial },
      { type: 'retried', reason, trial },
      { type: 'retried', reason, trial },
      { type: 'not_scored', reason, trial },
    ]);
  }
  expect(events).toHaveLength(10);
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

test('experiments that run at once take turns, so a later one does not wait for an earlier one', async () => {
  const plan = { main: ['Recall 11, both models'], trialsPerTask: { main: 4, other: 1 } };
  // Each has 2 configs x 1 task x 4 trials = 8 trials, for 3 places.
  const first = await start(plan);
  await expect
    .poll(async () => (await readExperiment(platform.admin, first)).lock?.trials.running)
    .toBeGreaterThan(0);
  const second = await start(plan);
  await follow(first);
  await follow(second);

  const firsts = startsOf(await readTrials(first));
  const seconds = startsOf(await readTrials(second));
  const from = seconds[0] ?? NaN;
  const until = Math.min(firsts.at(-1) ?? NaN, seconds.at(-1) ?? NaN);
  expect(from).toBeLessThan(until);
  const turns = [
    ...firsts.map((at) => ({ at, step: 1 })),
    ...seconds.map((at) => ({ at, step: -1 })),
  ]
    .filter(({ at }) => at >= from && at <= until)
    .sort((a, b) => a.at - b.at);
  expect(turns.length).toBeGreaterThan(6);
  // They are given places in turn. Those given out at the same moment can start in another order,
  // so one can be ahead by 2 for a moment, and never by more.
  let ahead = 0;
  for (const { step } of turns) {
    ahead += step;
    expect(Math.abs(ahead)).toBeLessThanOrEqual(2);
  }
});

test('an experiment keeps to its own concurrent trials, and all together to the places there are', async () => {
  const main = ['Recall 11, both models'];
  const narrow = await start({ main, trialsPerTask: { main: 3, other: 1 }, concurrentTrials: 1 });
  const wide = await start({ main, trialsPerTask: { main: 5, other: 1 }, concurrentTrials: 2 });
  let containers = 0;
  let wideAtOnce = 0;
  const readings = await follow(narrow, async () => {
    containers = Math.max(containers, (await platform.trialContainers()).length);
    const { lock } = await readExperiment(platform.admin, wide);
    wideAtOnce = Math.max(wideAtOnce, lock?.trials.running ?? 0);
  });
  await follow(wide);

  expect(Math.max(...readings.map(({ lock }) => lock?.trials.running ?? 0))).toBe(1);
  expect(wideAtOnce).toBe(2);
  expect(containers).toBe(PLACES);
});

describe('with a time limit shorter than the rate limit', () => {
  beforeAll(async () => {
    // 18 seconds. The canned model's limits last 20.
    await platform.restartApi({ TRIAL_TIME_LIMIT_MINUTES: '0.3' });
  });

  test('trials that wait on a rate limit pass all the same, and the waits at one time are one event', async () => {
    const address = await start({ main: ['Rate limit'], compared: ['Second build'] });
    const readings = await follow(address);

    expect(readings.at(-1)?.lock?.trials).toMatchObject({ finished: 2, notScored: 0 });
    const trials = await readTrials(address);
    expect(trials.map(outcome)).toEqual([
      oneAttempt('graded', 'passed'),
      oneAttempt('graded', 'passed'),
    ]);
    const events = await readEvents(address);
    expect(events).toMatchObject([
      { type: 'started' },
      { type: 'rate_limited', model: 'deepseek-v4-pro', trials: 2 },
      { type: 'completed' },
    ]);
    const [, limited] = events;
    const waited = limited?.type === 'rate_limited' ? limited.waitedMs : 0;
    expect(waited).toBeGreaterThan(19_000);
    expect(waited).toBeLessThan(40_000);
  });

  test('no trial starts on a rate-limited model until the wait has passed, and others go on', async () => {
    const task = await platform.addTask({
      question: 'Reply with the total of 12, 9 and 21. [canned-model: second-model-rate-limit]',
      checks: [{ type: 'final_answer_matches', name: 'Total stated', pattern: '42' }],
    });
    // This seed gives the order second, first, first, second model. The first trial waits, so the
    // third starts in the place of the second, and then it is the turn of the fourth.
    const plan = { main: [task], trialsPerTask: { main: 2, other: 1 }, concurrentTrials: 2 };
    const address = await start(plan, 3);
    await follow(address);

    const trials = await readTrials(address);
    expect(trials.map(({ config }) => config.name)).toEqual([
      'Second model',
      'House config',
      'House config',
      'Second model',
    ]);
    expect(trials.map(outcome)).toEqual(trials.map(() => oneAttempt('graded', 'passed')));
    const events = await readEvents(address);
    expect(events).toMatchObject([
      { type: 'started' },
      { type: 'rate_limited', model: 'qwen4-max', trials: 1 },
      { type: 'rate_limited', model: 'qwen4-max', trials: 1 },
      { type: 'completed' },
    ]);
    const [, limited] = events;
    if (limited?.type !== 'rate_limited') throw new Error('No rate limit');
    const from = Date.parse(limited.at);
    const until = from + limited.waitedMs;
    const [, , third = NaN, fourth = NaN] = trials.map(({ attempts }) =>
      Date.parse(attempts[0]?.startedAt ?? ''),
    );
    expect(third).toBeGreaterThan(from);
    expect(third).toBeLessThan(until);
    expect(fourth).toBeGreaterThanOrEqual(until);
  });
});
