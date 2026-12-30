import { setTimeout } from 'node:timers/promises';
import { beforeAll, describe, expect, test } from 'vitest';
import { readExperiment } from './experiment-drafts.js';
import { oneAttempt, outcome } from './trial-answers.js';
import { runConfigName } from './platform.js';
import { platform, start, follow, readTrials, readEvents } from './run-fixture.js';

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
      { type: 'rate_limited', model: 'gpt-6-luna', trials: 2 },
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
    const plan = {
      main: [task],
      trialsPerTask: { main: 2, other: 1 },
      execution: { concurrentTrials: 2 },
    };
    const address = await start(plan, 3);
    await follow(address);

    const trials = await readTrials(address);
    expect(trials.map(({ config }) => config.name)).toEqual([
      runConfigName('Second model'),
      runConfigName('House config'),
      runConfigName('House config'),
      runConfigName('Second model'),
    ]);
    expect(trials.map(outcome)).toEqual(trials.map(() => oneAttempt('graded', 'passed')));
    const events = await readEvents(address);
    expect(events).toMatchObject([
      { type: 'started' },
      { type: 'rate_limited', model: 'mistral-5-nano', trials: 1 },
      { type: 'rate_limited', model: 'mistral-5-nano', trials: 1 },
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
test('a proxy outage pauses at the fifth fault, keeps an exhausted trial and resumes when the link answers', async () => {
  await platform.restart({ PROXY_FAULTS_BEFORE_PAUSE: '5', PROXY_CHECK_SECONDS: '1' });
  await platform.compose('stop', '--timeout', '1', 'canned-model');
  let address: string;
  try {
    address = await start({
      main: ['Order total'],
      execution: { concurrentTrials: 1 },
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
    { main: [task], execution: { concurrentTrials: 1 }, trialsPerTask: { main: 2, other: 1 } },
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
  const address = await start({ main: ['Provider outage'], execution: { concurrentTrials: 1 } });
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
