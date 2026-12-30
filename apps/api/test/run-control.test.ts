import { setTimeout } from 'node:timers/promises';
import { expect, test } from 'vitest';
import { configVersionListSchema } from '../src/configs/config.schema.js';
import { experimentTrialsSchema } from '../src/experiments/experiment.schema.js';
import { readExperiment } from './experiment-drafts.js';
import { lastAttempt, oneAttempt, outcome, typesIn } from './trial-answers.js';
import {
  PLACES,
  platform,
  start,
  follow,
  readEvents,
  readTrials,
  startsOf,
  timesOf,
  waitForCounts,
} from './run-fixture.js';

const QUICK_FIRST = 1;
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
    await platform.admin.ok(200, 'PUT', `${address}/concurrent-trials`, body);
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
  const list = await platform.admin.call('GET', address + '/trials?awaiting-diagnosis=left-out');
  expect(experimentTrialsSchema.parse(list.body)).toMatchObject([
    ...Array.from({ length: 2 }, () => ({ result: 'passed', countsAs: 'passed' })),
    ...Array.from({ length: 4 }, () => ({ state: 'cancelled', result: null, countsAs: null })),
  ]);

  const finished = await platform.admin.call('GET', address + '/trials?counts-as=scored');
  expect(finished.body).toMatchObject([{ result: 'passed' }, { result: 'passed' }]);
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
  const narrow = await start({
    main,
    trialsPerTask: { main: 3, other: 1 },
    execution: { concurrentTrials: 1 },
  });
  // With the one above it could take 5 places, and there are 3.
  const wide = await start({
    main,
    trialsPerTask: { main: 5, other: 1 },
    execution: { concurrentTrials: 4 },
  });
  let containers = 0;
  const readings = await follow(narrow, async () => {
    containers = Math.max(containers, (await platform.trialContainers()).length);
  });
  await follow(wide);

  expect(Math.max(...readings.map(({ lock }) => lock?.trials.running ?? 0))).toBe(1);
  expect(containers).toBe(PLACES);
});

test('the event log keeps why an unavailable config paused the run, also after it goes on', async () => {
  const { admin } = platform;
  const address = await start({
    main: ['Recall 11, both models'],
    trialsPerTask: { main: 3, other: 1 },
    execution: { concurrentTrials: 1 },
  });
  await waitForCounts(address, ({ running }) => running > 0);
  const [config] = configVersionListSchema.parse(
    await admin.read('GET', address + '/config-versions'),
  );
  if (!config) throw new Error('Missing config');
  const model = '/api/model-entries/' + config.modelEntryId;
  const detail: unknown = expect.stringMatching(/disabled.*new experiment/i);
  await admin.ok(201, 'POST', model + '/disable', {});
  try {
    expect((await follow(address)).at(-1)).toMatchObject({ state: 'paused', pause: { detail } });
  } finally {
    await admin.call('POST', model + '/approve', {});
  }
  await admin.ok(200, 'POST', address + '/resume');
  expect((await follow(address)).at(-1)?.state).toBe('completed');
  expect(await readEvents(address)).toMatchObject([
    { type: 'started' },
    { type: 'paused', by: null, reason: 'config unavailable', detail },
    { type: 'resumed' },
    { type: 'completed' },
  ]);
});
