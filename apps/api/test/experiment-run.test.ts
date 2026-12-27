import { setTimeout } from 'node:timers/promises';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { adapterListSchema } from '../src/adapters/adapter.schema.js';
import { configVersionListSchema } from '../src/configs/config.schema.js';
import {
  experimentTrialsSchema,
  madeExperimentSchema,
  type ExperimentAnswer,
} from '../src/experiments/experiment.schema.js';
import {
  statisticalCalibrationSchema,
  type StatisticalCalibrationAnswer,
} from '../src/experiments/statistical-calibration.schema.js';
import { taskResultsSchema } from '../src/experiments/results.schema.js';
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
  // From the comparison down to each trial, retries are still one Not scored result.
  const { body } = await platform.admin.call('GET', `${address}/results/tasks`);
  const tasks = taskResultsSchema.parse(body);
  expect(tasks).toHaveLength(2);
  const outage = tasks.find((task) => task.name === 'Provider outage');
  expect(outage?.configs).toHaveLength(2);
  for (const config of outage?.configs ?? []) {
    expect(config.notScored).toBe(1);
    expect(config.trials).toHaveLength(1);
    const [trial] = config.trials;
    expect(trial).toMatchObject({
      result: 'not_scored_provider_fault',
      attempts: [1, 2, 3, 4].map((number) => ({
        number,
        ending: 'not_scored_provider_fault',
      })),
    });
    if (!trial) throw new Error('No trial');
    for (const attempt of trial.attempts) expect(attempt.reason).toBeTypeOf('string');
    const evidence = await platform.readTrial(trial.id);
    expect(evidence).toMatchObject({
      task: { versionId: outage?.taskVersionId },
      config: { versionId: config.configVersionId },
      run: { place: trial.place, experiment: { id: address.split('/').at(-1) } },
      result: trial.result,
    });
  }
  for (const { attempts } of trials) {
    const starts = attempts.map(({ startedAt }) => Date.parse(startedAt ?? ''));
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(starts).not.toContain(NaN);
  }
});

async function readCalibration(address: string): Promise<StatisticalCalibrationAnswer> {
  const { body } = await platform.admin.call('GET', `${address}/statistical-calibration`);
  return statisticalCalibrationSchema.parse(body);
}

async function waitForCalibration(address: string, state: StatisticalCalibrationAnswer['state']) {
  const deadline = Date.now() + 160_000;
  for (;;) {
    const calibration = await readCalibration(address);
    if (calibration.state === state) return calibration;
    if (Date.now() > deadline) {
      const log = await platform.compose('logs', '--tail', '40', 'orchestrator', 'grading');
      throw new Error(`Still ${calibration.state}, not ${state}\n${log}`);
    }
    await setTimeout(200);
  }
}

async function workedOutCalibration(address: string) {
  const calibration = await waitForCalibration(address, 'worked_out');
  if (calibration.state !== 'worked_out') throw new Error('It is not worked out');
  return calibration;
}

test('a locked experiment gets the statistical calibration of its own design, as the grading service gives it', async () => {
  const main = Array.from(
    { length: 10 },
    (_, at) => `Recall ${String(at + 1).padStart(2, '0')}, second model only`,
  );
  const plan: NamedPlan = {
    main,
    other: ['Report 12, neither model'],
    analysis: { confidenceLevel: 90 },
  };
  const address = await start(plan, 2026);
  expect(await readCalibration(address)).toEqual({ state: 'waiting' });

  const calibration = await workedOutCalibration(address);

  // The effects are those of the simulated power table of docs/prd/run-size.md.
  const request = {
    tasks: 10,
    trials: 1,
    comparisons: 1,
    effects: [
      { baseline_pass_rate: 0.5, config_pass_rate: 0.5 },
      { baseline_pass_rate: 0.2, config_pass_rate: 0.8 },
      { baseline_pass_rate: 0.4, config_pass_rate: 0.8 },
      { baseline_pass_rate: 0.5, config_pass_rate: 0.75 },
    ],
    variation: 0,
    level: 0.9,
    runs: 1500,
    seed: 2026,
  };
  expect(calibration).toMatchObject({ request, result: { runs: 1500, method: { seed: 2026 } } });
  const asked = await platform.runIn(
    'api',
    `fetch(process.env.GRADING_URL + '/statistical-calibration', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: ${JSON.stringify(JSON.stringify(request))},
    }).then(async (answer) => console.log(await answer.text()));`,
  );
  expect(calibration.result).toEqual(JSON.parse(asked));
  await follow(address);
});

test('a statistical calibration is worked out once, and one of few main tasks says why it finds nothing', async () => {
  const address = await start({
    main: ['Recall 01, second model only', 'Recall 11, both models'],
    compared: ['Second model', 'Second build'],
    trialsPerTask: { main: 2, other: 1 },
  });
  const calibration = await workedOutCalibration(address);

  expect(calibration).toMatchObject({ request: { tasks: 2, trials: 2, comparisons: 2 } });
  const { result } = calibration;
  expect(result.method).toMatchObject({ correction: 'holm', comparisons: 2, resamples: 10_000 });
  expect(result.effects).toHaveLength(4);
  for (const { verdicts, stopped_by } of result.effects) {
    expect(verdicts).toEqual({ better: 0, worse: 0, inconclusive: 0, no_verdict: 1 });
    expect(stopped_by).toMatchObject([{ rule: 'too_few_main_tasks', main_tasks: 2, needed: 10 }]);
  }

  await follow(address);
  await platform.restart({});
  // Another experiment gets its own only after the orchestrator has looked at what is still to do.
  const later = await start({ main: ['Harness crash'], compared: ['Second build'] });
  await waitForCalibration(later, 'worked_out');
  expect(await readCalibration(address)).toEqual(calibration);
  await follow(later);
});

test('without the grading service the calibration says so and the run goes on, and it is worked out once the service is back', async () => {
  await platform.compose('stop', 'grading');
  // No trial of it is graded.
  const address = await start({ main: ['Harness crash'], compared: ['Second build'] });

  await waitForCalibration(address, 'not_reachable');
  const readings = await follow(address);
  expect(readings.at(-1)).toMatchObject({ state: 'completed', lock: { trials: { finished: 2 } } });

  await platform.compose('start', 'grading');
  await waitForCalibration(address, 'worked_out');
});

test('a copy of a completed experiment is a draft with its plan, and none of its results', async () => {
  const address = await start({ main: ['Recall 11, both models'] });
  const completed = (await follow(address)).at(-1);
  expect(completed).toMatchObject({ state: 'completed', lock: { trials: { finished: 2 } } });

  const { status, body } = await platform.admin.call('POST', `${address}/copies`);

  expect(status).toBe(201);
  const { id } = madeExperimentSchema.parse(body);
  const copy = `/api/projects/${platform.project}/experiments/${id}`;
  const copied = await readExperiment(platform.admin, copy);
  expect(copied).toMatchObject({
    state: 'draft',
    lock: null,
    copiedFrom: { id: completed?.id, name: completed?.name },
  });
  expect(completed?.plan.hypothesis).not.toBe('');
  expect(copied.plan).toEqual({ ...completed?.plan, hypothesis: '' });
  expect((await platform.admin.call('GET', `${copy}/trials`)).body).toEqual([]);
  expect(await readExperiment(platform.admin, address)).toEqual(completed);
});

test('a comparison runs the same task in the exact releases selected by its configs', async () => {
  const { admin, project } = platform;
  const sections = adapterListSchema.parse((await admin.call('GET', '/api/adapters')).body);
  const pair = sections.find(({ builds }) => builds.length > 1);
  const [latest, earlier] = pair?.builds ?? [];
  if (!latest || !earlier) throw new Error('Expected two shipped releases');
  const task = 'Order total';
  const original = await platform.runTrial(task);
  expect(original.result).toBe('passed');

  const baseline = 'Fewer steps';
  const compared = 'Second model';
  const address = await makeDraft(
    admin,
    project,
    { baseline, compared: [compared], main: [task] },
    'Harness upgrade',
  );
  const { plan, name } = await readExperiment(admin, address);
  const versions = configVersionListSchema.parse(
    (await admin.call('GET', `/api/projects/${project}/config-versions`)).body,
  );
  const house = versions.find((version) => version.versionId === original.config.versionId);
  if (!house) throw new Error('Expected the original config');
  const configChanges = [earlier, latest].map(({ id }, index) => ({
    configVersionId: index ? plan.compared[0]?.configVersionId : plan.baselineId,
    harnessBuildId: id,
    modelEntryId: house.modelEntryId,
    settings: house.settings,
    reason: 'Compare releases',
  }));
  const saved = await admin.call('PUT', address, { name, plan, configChanges });
  expect(saved.status).toBe(200);
  expect((await admin.call('POST', `${address}/start`, {})).status).toBe(202);
  await follow(address);
  const trials = await readTrials(address);
  expect(trials).toHaveLength(2);
  for (const trial of trials) {
    expect(trial.task.versionId).toBe(original.task.versionId);
    expect(trial.result).toBe('passed');
    const release = trial.config.name === baseline ? earlier : latest;
    expect(trial.attempts[0]?.trace[0]).toMatchObject({
      type: 'session_started',
      harness_version: release.version,
    });
    expect(trial.attempts[0]?.output?.finalAnswer).toBe('The total is 42.');
    expect(trial.totals.modelCalls).toBe(1);
  }
  expect(new Set(trials.map(({ config }) => config.name))).toEqual(new Set([baseline, compared]));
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
