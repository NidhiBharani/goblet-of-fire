import { setTimeout } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { z } from 'zod';
import {
  experimentTrialsSchema,
  type ExperimentAnswer,
} from '../src/experiments/experiment.schema.js';
import { runEventsSchema, type RunEvent } from '../src/experiments/run-event.schema.js';
import type { TrialAnswer } from '../src/trials/trial.schema.js';
import { makeDraft, readExperiment, type NamedPlan } from './experiment-drafts.js';
import { fourAttempts, lastAttempt, oneAttempt, outcome, typesIn } from './trial-answers.js';
import { WholePlatform } from './whole-platform.js';

/** Fewer than a round of these experiments holds trials, so that some always have to wait. */
const PLACES = 3;

const QUICK_FIRST = 1;

let platform: WholePlatform;

beforeAll(async () => {
  platform = await WholePlatform.start({
    CONCURRENT_TRIALS: String(PLACES),
    // The scripted provider faults in the run events test exhaust eight attempts.
    PROXY_FAULTS_BEFORE_PAUSE: '10',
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
    await setTimeout(100);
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
  return runEventsSchema.parse((await platform.admin.call('GET', `${address}/run-events`)).body);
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

/** Waits until the trials of an experiment stand like this. */
async function waitForCounts(
  address: string,
  until: (trials: NonNullable<ExperimentAnswer['lock']>['trials']) => boolean,
): Promise<ExperimentAnswer> {
  const deadline = Date.now() + 90_000;
  for (;;) {
    const experiment = await readExperiment(platform.admin, address);
    if (experiment.lock && until(experiment.lock.trials)) return experiment;
    if (Date.now() > deadline) {
      const log = await platform.compose('logs', '--tail', '40', 'orchestrator');
      throw new Error(`Still waiting: ${JSON.stringify(experiment.lock)}\n${log}`);
    }
    await setTimeout(100);
  }
}

test('a paused experiment starts no trial, and resumed runs only those without a result', async () => {
  // 2 configs x 1 task x 3 trials of about 20 seconds.
  const address = await start({ main: ['Short wait'], trialsPerTask: { main: 3, other: 1 } });
  await waitForCounts(address, ({ running }) => running === PLACES);

  await platform.admin.call('POST', `${address}/pause`);
  const paused = await waitForCounts(address, ({ running }) => running === 0);
  // Longer than the orchestrator takes to look for waiting trials.
  await setTimeout(3_000);

  expect(paused).toMatchObject({ state: 'paused', pause: { by: 'Mara' } });
  expect(await readExperiment(platform.admin, address)).toEqual(paused);
  expect(paused.lock?.trials).toMatchObject({ finished: 3, waiting: 3 });
  const before = await readTrials(address);
  expect(before.slice(0, 3).map(outcome)).toEqual(
    Array.from({ length: 3 }, () => oneAttempt('graded', 'passed')),
  );
  expect(before.slice(3)).toMatchObject(
    Array.from({ length: 3 }, () => ({ state: 'planned', result: null, attempts: [] })),
  );

  const allow = async (concurrentTrials: number) =>
    platform.admin.call('PUT', `${address}/concurrent-trials`, { concurrentTrials });
  await allow(1);
  await platform.admin.call('POST', `${address}/resume`);
  await waitForCounts(address, ({ running }) => running === 1);
  // There are more places, and they stay empty.
  await setTimeout(3_000);
  expect((await readExperiment(platform.admin, address)).lock?.trials).toMatchObject({
    running: 1,
    waiting: 2,
  });
  await allow(2);
  await waitForCounts(address, ({ running, waiting }) => running === 2 && waiting === 1);

  expect((await follow(address)).at(-1)).toMatchObject({
    state: 'completed',
    lock: { trials: { finished: 6, running: 0, waiting: 0, notScored: 0, cancelled: 0 } },
  });
  const after = await readTrials(address);
  expect(after.slice(0, 3)).toEqual(before.slice(0, 3));
  expect(after.map(outcome)).toEqual(
    Array.from({ length: 6 }, () => oneAttempt('graded', 'passed')),
  );

  for (const [control, verb] of [
    ['pause', 'paused'],
    ['resume', 'resumed'],
    ['cancel', 'cancelled'],
  ] as const) {
    expect(await platform.admin.call('POST', `${address}/${control}`), control).toMatchObject({
      status: 409,
      body: { message: `The experiment is completed, so it cannot be ${verb}.` },
    });
  }
});

test('no trial starts after the moment of a pause, not even one that was just given a place', async () => {
  const address = await start({ main: ['Long wait'], trialsPerTask: { main: 3, other: 1 } });
  await waitForCounts(address, ({ waiting }) => waiting < 6);
  await platform.admin.call('POST', `${address}/pause`);
  await setTimeout(3_000);

  const { pause } = await readExperiment(platform.admin, address);
  const { body } = await platform.admin.call('GET', `${address}/trials`);
  const trials = experimentTrialsSchema.parse(body);
  for (const { startedAt } of trials) {
    if (startedAt !== null) expect(startedAt <= (pause?.at ?? '')).toBe(true);
  }
  expect(trials.map(({ state }) => state)).toEqual(
    trials.map(({ startedAt }) => (startedAt === null ? 'planned' : 'running')),
  );

  // Those that had no start yet still get one.
  await platform.admin.call('POST', `${address}/resume`);
  await waitForCounts(address, ({ running }) => running === PLACES);
  await platform.admin.call('POST', `${address}/cancel`);
  await platform.waitUntilClean();
});

test('a cancelled experiment ends the containers of its trials, and keeps the results there are', async () => {
  // With this seed the round of the quick task comes first, so its two trials end while three of
  // the four that wait for an hour are going.
  const address = await start(
    {
      main: ['Recall 11, both models'],
      other: ['Long wait'],
      trialsPerTask: { main: 1, other: 2 },
    },
    QUICK_FIRST,
  );
  await waitForCounts(address, ({ finished, running }) => finished === 2 && running === PLACES);
  await platform.waitForTrial(await idAt(address, 5), ({ attempts }) =>
    attempts.flatMap(typesIn).includes('tool_call'),
  );
  const before = await readTrials(address);

  expect(await platform.admin.call('POST', `${address}/cancel`)).toMatchObject({
    status: 200,
    body: {
      state: 'cancelled',
      lock: { trials: { finished: 2, running: 0, waiting: 0, notScored: 0, cancelled: 4 } },
    },
  });
  await platform.waitUntilClean();

  const after = await readTrials(address);
  expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
  expect(after.slice(0, 2).map(outcome)).toEqual(
    Array.from({ length: 2 }, () => oneAttempt('graded', 'passed')),
  );
  expect(after.slice(2).map(outcome)).toEqual([
    ...Array.from({ length: 3 }, () => oneAttempt('cancelled', null)),
    { state: 'cancelled', result: null, attempts: [] },
  ]);
  // What it did until then can still be read, its model calls included.
  expect(typesIn(lastAttempt(after[4] ?? fail()))).toEqual(
    expect.arrayContaining(['session_started', 'model_call', 'tool_call']),
  );
  expect(await readExperiment(platform.admin, address)).toMatchObject({ state: 'cancelled' });

  // The places are free again.
  expect(await platform.runTrial('Order total')).toMatchObject({ result: 'passed' });
});

test('a trial that is cancelled while its grading waits gets no result afterwards', async () => {
  await platform.compose('stop', '--timeout', '1', 'grading');
  const address = await start({
    main: ['Recall 11, both models'],
    compared: ['Second model', 'Second build'],
  });
  const ids = [await idAt(address, 1), await idAt(address, 2), await idAt(address, 3)];
  for (const id of ids) await platform.waitForTrial(id, ({ state }) => state === 'completed');

  await platform.admin.call('POST', `${address}/cancel`);
  await platform.compose('up', '--no-deps', '--wait', 'grading');
  // The three hold every place until their grading has been tried again, so this one runs after it.
  expect(await platform.runTrial('Order total')).toMatchObject({ result: 'passed' });
  await platform.waitUntilClean();

  expect((await readTrials(address)).map(outcome)).toEqual(
    Array.from({ length: 3 }, () => oneAttempt('cancelled', null)),
  );
  expect((await readTrials(address)).flatMap(({ checkResults }) => checkResults)).toEqual([]);
});

async function idAt(address: string, place: number): Promise<string> {
  const { body } = await platform.admin.call('GET', `${address}/trials`);
  return experimentTrialsSchema.parse(body)[place - 1]?.id ?? fail();
}

function fail(): never {
  throw new Error('The experiment has no such trial');
}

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
  // With the one above it could take 5 places, and there are 3.
  const wide = await start({ main, trialsPerTask: { main: 5, other: 1 }, concurrentTrials: 4 });
  let containers = 0;
  const readings = await follow(narrow, async () => {
    containers = Math.max(containers, (await platform.trialContainers()).length);
  });
  await follow(wide);

  expect(Math.max(...readings.map(({ lock }) => lock?.trials.running ?? 0))).toBe(1);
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

test('the estimate uses earlier trials of the config version and stays fixed at the lock', async () => {
  await platform.runTrial('Priced calls', 'Fewer steps');
  await platform.runTrial('Order total', 'Fewer steps');
  const address = await makeDraft(platform.admin, platform.project, {
    main: ['Order total'],
    compared: ['Fewer steps'],
  });
  const { estimate } = await readExperiment(platform.admin, address);
  // (2100 + 1000)/2 input tokens and (30 + 10)/2 output tokens.
  const fewer = estimate?.configs[1];
  expect(fewer).toMatchObject({
    source: 'earlier trials',
    averages: { inputTokens: 1550, outputTokens: 20 },
    tokens: 1570,
  });
  expect(fewer?.averages.seconds).toBeGreaterThan(0);
  expect(fewer?.averages.seconds).toBeLessThan(71.25);
  expect((await platform.admin.call('POST', address + '/start')).status).toBe(202);
  expect((await follow(address)).at(-1)?.estimate).toEqual(estimate);
});

test('the estimate uses plan prices, but the spending cap counts reported cost first and pauses new starts', async () => {
  const address = await makeDraft(platform.admin, platform.project, {
    main: ['Missing price'],
    trialsPerTask: { main: 2, other: 1 },
    concurrentTrials: 2,
  });
  const { plan, name, estimate } = await readExperiment(platform.admin, address);
  const prices = Object.fromEntries(
    (estimate?.configs ?? []).map(({ modelEntryId }) => [
      modelEntryId,
      { inputUsdPerMillion: 1, outputUsdPerMillion: 5 },
    ]),
  );
  const cap = { unit: 'usd', amount: 0.1 };
  const execution = { ...plan.execution, spendingCap: cap };
  expect(
    (await platform.admin.call('PUT', address, { name, plan: { ...plan, execution, prices } }))
      .status,
  ).toBe(200);
  expect((await platform.admin.call('POST', address + '/start')).status).toBe(202);
  expect((await follow(address)).at(-1)).toMatchObject({
    state: 'paused',
    pause: { reason: 'spending cap reached', by: null },
  });
  const paused = await waitForCounts(address, ({ running }) => running === 0);
  // Two trials already going. Each reports $0.10, then 1100 input and 10 output
  // without a price. $0.10 + (1100 + 10 x 5)/1M = $0.10115.
  expect(paused).toMatchObject({
    budget: { cap, costUsd: 0.2023, tokens: 4260 },
    lock: { trials: { finished: 2, waiting: 2 } },
  });
  expect(paused.budget?.shareUsed).toBeCloseTo(2.023);
  const raise = async (amount: number) =>
    platform.admin.call('PUT', address + '/spending-cap', { unit: 'usd', amount });
  expect((await platform.admin.call('POST', address + '/resume')).status).toBe(409);
  expect((await raise(0.2)).status).toBe(409);
  expect((await raise(0.2023)).status).toBe(409);
  expect(await raise(1)).toMatchObject({ status: 200, body: { state: 'running', pause: null } });
  expect((await follow(address)).at(-1)).toMatchObject({
    state: 'completed',
    budget: { costUsd: 0.4046, tokens: 8520, shareUsed: 0.4046 },
  });
  expect((await readTrials(address)).map(outcome)).toEqual(
    Array.from({ length: 4 }, () => oneAttempt('graded', 'passed')),
  );
  expect(await readEvents(address)).toMatchObject([
    { type: 'started' },
    { type: 'paused', reason: 'spending cap reached' },
    { type: 'spending_cap_changed', from: cap, to: { unit: 'usd', amount: 1 } },
    { type: 'resumed' },
    { type: 'completed' },
  ]);
});

test('a proxy outage pauses at the fifth fault, keeps an exhausted trial and resumes when the link answers', async () => {
  await platform.restart({ PROXY_FAULTS_BEFORE_PAUSE: '5', PROXY_CHECK_SECONDS: '1' });
  await platform.compose('stop', '--timeout', '1', 'canned-model');
  let address: string;
  try {
    address = await start({
      main: ['Order total'],
      concurrentTrials: 1,
      trialsPerTask: { main: 2, other: 1 },
    });
    // The first trial has one attempt and three retries. The second gets as far as one attempt.
    const stopped = (await follow(address)).at(-1);
    expect(stopped).toMatchObject({
      state: 'paused',
      pause: { by: null, reason: 'proxy link not reachable' },
      lock: { trials: { notScored: 1, running: 0, waiting: 3 } },
    });
    await setTimeout(2500);
    const trials = await readTrials(address);
    expect(trials.map(({ attempts }) => attempts.length)).toEqual([4, 1, 0, 0]);
    expect(trials.map(({ result }) => result)).toEqual([
      'not_scored_provider_fault',
      null,
      null,
      null,
    ]);
    expect(await readExperiment(platform.admin, address)).toEqual(stopped);
  } finally {
    await platform.compose('up', '--no-deps', '--wait', 'canned-model');
  }
  await expect
    .poll(async () => (await readExperiment(platform.admin, address)).state, { timeout: 20000 })
    .not.toBe('paused');
  expect((await follow(address)).at(-1)).toMatchObject({
    state: 'completed',
    lock: { trials: { finished: 3, notScored: 1 } },
  });
  const trials = await readTrials(address);
  expect(trials.map(({ attempts }) => attempts.length)).toEqual([4, 2, 1, 1]);
  expect(trials.map(({ result }) => result)).toEqual([
    'not_scored_provider_fault',
    'passed',
    'passed',
    'passed',
  ]);
  const events = await readEvents(address);
  expect(events.slice(-4)).toMatchObject([
    { type: 'paused', reason: 'proxy link not reachable', by: null },
    { type: 'resumed', by: null },
    { type: 'retried' },
    { type: 'completed' },
  ]);
  const resumed = events.find((event) => event.type === 'resumed');
  expect(resumed?.proxyLinkAwayMs).toBeGreaterThanOrEqual(2500);
});

test('a token cap counts calls of all attempts, even when their cost is unknown', async () => {
  // Stop from inside uses 1000 input and 30 output on each of four attempts.
  const address = await start({
    main: ['Stop from inside'],
    concurrentTrials: 1,
    compared: ['Second build'],
    spendingCap: { unit: 'tokens', amount: 4120 },
  });
  expect((await follow(address)).at(-1)).toMatchObject({
    state: 'paused',
    pause: { reason: 'spending cap reached' },
    budget: { tokens: 4120, costUsd: null, shareUsed: 1 },
    lock: { trials: { waiting: 1, notScored: 1 } },
  });
  expect((await readTrials(address)).map(({ attempts }) => attempts.length)).toEqual([4, 0]);
  await platform.admin.call('POST', address + '/cancel');
});

test('provider faults with an answer in between do not pause an experiment', async () => {
  await platform.restart({
    PROXY_FAULTS_BEFORE_PAUSE: '2',
    PROXY_CHECK_SECONDS: '600',
    PLATFORM_FAULT_RETRIES: '0',
  });
  const task = await platform.addTask({
    question: 'Reply with 42. [canned-model: second-model-unreachable]',
    checks: [{ type: 'final_answer_matches', name: 'Total stated', pattern: '42' }],
  });
  // The same seed as the rate-limit test gives second, first, first, second.
  const address = await start(
    { main: [task], concurrentTrials: 1, trialsPerTask: { main: 2, other: 1 } },
    3,
  );
  expect((await follow(address)).at(-1)?.state).toBe('completed');
  expect((await readTrials(address)).map(({ result }) => result)).toEqual([
    'not_scored_provider_fault',
    'passed',
    'passed',
    'not_scored_provider_fault',
  ]);
  expect((await readEvents(address)).map((event) => event.type)).toEqual([
    'started',
    'not_scored',
    'not_scored',
    'completed',
  ]);
});

test('the owner can resume and cancel during a proxy outage', async () => {
  await platform.restart({ PROXY_FAULTS_BEFORE_PAUSE: '2', PROXY_CHECK_SECONDS: '600' });
  const address = await start({ main: ['Provider outage'], concurrentTrials: 1 });
  const pause = { reason: 'proxy link not reachable' };
  expect((await follow(address)).at(-1)).toMatchObject({ state: 'paused', pause });
  expect(await platform.admin.call('POST', address + '/resume')).toMatchObject({
    status: 200,
    body: { state: 'running' },
  });
  // Two more consecutive faults exhaust the trial and cause a second pause.
  expect((await follow(address)).at(-1)).toMatchObject({ state: 'paused', pause });
  expect(await platform.admin.call('POST', address + '/cancel')).toMatchObject({
    status: 200,
    body: { state: 'cancelled' },
  });
  expect(await readTrials(address)).toMatchObject([
    { state: 'fault', result: 'not_scored_provider_fault' },
    { state: 'cancelled', result: null, attempts: [] },
  ]);
  expect(
    (await readEvents(address)).filter(
      (event) => event.type === 'resumed' || event.type === 'cancelled',
    ),
  ).toMatchObject([
    { type: 'resumed', by: 'Mara', proxyLinkAwayMs: null },
    { type: 'cancelled', by: 'Mara' },
  ]);
});
