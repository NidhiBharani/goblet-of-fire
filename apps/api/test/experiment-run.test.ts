import { readMail } from './inbox.js';
import { adminEmail } from './platform.js';
import { setTimeout } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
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
import { runEventsSchema, type RunEvent } from '../src/experiments/run-event.schema.js';
import { validitySchema, type Validity } from '../src/experiments/validity.schema.js';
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
  const scripted = [...plan.main, ...(plan.other ?? [])].some((name) =>
    ['Harness crash', 'Long wait', 'Short wait'].includes(name),
  );
  const address = await makeDraft(
    platform.admin,
    platform.project,
    scripted ? { ...plan, baseline: 'Script tools', compared: ['Script comparison'] } : plan,
  );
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
    'groups',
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
  const inbox = 'http://' + (await platform.address('mailpit', 8025));
  expect(await readMail(inbox, adminEmail, 'Experiment status')).toContain(
    address.replace('/api/', '/') + '/run',
  );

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

test('the settings of a run are read back from what its trials recorded', async () => {
  const address = await start({ main: ['Recall 01, second model only', 'Recall 11, both models'] });
  await follow(address);
  const { settings, judge } = await readValidity(address);
  expect(judge).toBeNull();
  expect(settings).toMatchObject({ scored: 4, matching: 4, modelUnchecked: 0, withoutEvidence: 0 });
  expect(settings?.configs.map(({ settings }) => settings)).toEqual(
    ['deepseek-v4-pro', 'qwen4-max'].map((model) => {
      const all = (value: string | null) => [{ value, trials: 2, matches: true }];
      return [
        { setting: 'memory', requested: 'on', applied: all('empty') },
        { setting: 'thinking_effort', requested: null, applied: all(null) },
        { setting: 'temperature', requested: null, applied: all(null) },
        { setting: 'max_output_tokens', requested: null, applied: all(null) },
        // No trial reached it, so none was stopped.
        { setting: 'step_budget', requested: 30, applied: [] },
        { setting: 'model', requested: model, applied: all(model) },
      ];
    }),
  );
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
  for (const configName of ['Script tools', 'Script comparison']) {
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

async function readValidity(address: string): Promise<Validity> {
  const { body } = await platform.admin.call('GET', `${address}/validity`);
  return validitySchema.parse(body);
}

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

  const baseline = 'Earlier release';
  const compared = 'Latest release';
  const source = configVersionListSchema
    .parse((await admin.call('GET', '/api/projects/' + project + '/config-versions')).body)
    .find((v) => v.name === 'House config');
  if (!source) throw new Error('Missing house version');
  for (const config of [baseline, compared]) {
    expect(
      (
        await admin.call('POST', '/api/projects/' + project + '/configs', {
          name: config,
          modelEntryId: source.modelEntryId,
          harnessBuildId: source.harnessBuildId,
          settings: { ...source.settings, stepBudget: 28 },
          reason: 'Independent release comparison',
        })
      ).status,
    ).toBe(201);
  }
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
    baseline: 'Script tools',
    compared: ['Script comparison'],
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
    const plan = {
      main: [task],
      trialsPerTask: { main: 2, other: 1 },
      execution: { concurrentTrials: 2 },
    };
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
    baseline: 'Script tools',
    compared: ['Script comparison'],
    trialsPerTask: { main: 2, other: 1 },
    execution: { concurrentTrials: 2 },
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
  const budgetPath = '/api/projects/' + platform.project + '/budget';
  const used = z
    .object({ spentUsd: z.number() })
    .parse((await platform.admin.call('GET', budgetPath)).body);
  await platform.admin.call('PUT', budgetPath, { amountUsd: used.spentUsd + 0.81 });
  expect((await raise(1.02)).status).toBe(409);
  expect(await raise(1)).toMatchObject({ status: 200, body: { state: 'running', pause: null } });
  const changed = await readExperiment(platform.admin, address);
  expect(changed.review.overrides).toContainEqual(
    expect.objectContaining({ setting: 'spendingCap', value: '$1.00' }),
  );
  expect((await platform.admin.call('GET', address + '/repeat-preview')).body).toMatchObject({
    plan: { execution: { spendingCap: { unit: 'usd', amount: 1 } } },
  });
  await platform.admin.call('PUT', budgetPath, { amountUsd: null });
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

test('a token cap counts calls of all attempts, even when their cost is unknown', async () => {
  // Stop from inside uses 1000 input and 30 output on each of four attempts.
  const address = await start({
    main: ['Stop from inside'],
    baseline: 'Script tools',
    execution: { concurrentTrials: 1, spendingCap: { unit: 'tokens', amount: 4120 } },
    compared: ['Script comparison'],
  });
  expect((await follow(address)).at(-1)).toMatchObject({
    state: 'paused',
    pause: { reason: 'spending cap reached' },
    budget: { tokens: 4120, costUsd: null, shareUsed: 1 },
    lock: { trials: { waiting: 1, notScored: 1 } },
  });
  expect((await readTrials(address)).map(({ attempts }) => attempts.length)).toEqual([4, 0]);
  const budget = '/api/projects/' + platform.project + '/budget';
  try {
    expect((await platform.admin.call('PUT', budget, { amountUsd: 0 })).status).toBe(200);
    const raised = await platform.admin.call('PUT', address + '/spending-cap', {
      unit: 'tokens',
      amount: 9000,
    });
    expect(raised).toMatchObject({ status: 409, body: { code: 'project_budget' } });
    expect((await readExperiment(platform.admin, address)).state).toBe('paused');
    expect((await readEvents(address)).some((event) => event.type === 'resumed')).toBe(false);
  } finally {
    await platform.admin.call('POST', address + '/cancel');
    await platform.admin.call('PUT', budget, { amountUsd: null });
  }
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

test(
  'linked sessions grade the last answer and share only the last completed memory in run order',
  { timeout: 600_000 },
  async () => {
    const { admin, project } = platform;
    const root = '/api/projects/' + project;
    const house = configVersionListSchema
      .parse((await admin.call('GET', root + '/config-versions')).body)
      .find((v) => v.name === 'House config');
    if (!house) throw new Error('Missing House config');
    const reason = 'Check memory across sessions';
    const make = async (path: string, body: Record<string, unknown>) => {
      const answer = await admin.call('POST', root + '/' + path, { ...body, reason });
      expect(answer.status).toBe(201);
      return z.object({ versionId: z.string() }).parse(answer.body).versionId;
    };
    const seedMemoryVersionId = await make('seed-memories', {
      name: 'Blue',
      text: 'Reference is blue.',
    });
    const profileVersionId = await make('profiles', {
      name: 'Reference',
      instructions: 'Check the reference.',
      seedMemoryVersionId,
    });
    const config = async (
      name: string,
      memoryMode: string,
      stepBudget = 30,
      version = profileVersionId,
    ) =>
      make('configs', {
        name,
        harnessBuildId: house.harnessBuildId,
        modelEntryId: house.modelEntryId,
        settings: {
          memoryMode,
          stepBudget,
          profiles: { mode: 'named', profileVersionId: version },
        },
      });
    await config('Seeded', 'on_from_seed');
    await config('Disabled', 'off');
    const initial = await make('seed-memories', { name: 'Initial', text: 'Customer reference.' });
    const sharedProfile = await make('profiles', {
      name: 'Shared notes',
      instructions: 'Check the reference.',
      seedMemoryVersionId: initial,
    });
    await config('Across trials', 'shared', 30, sharedProfile);
    await config('Two calls', 'on', 2);
    const recall = 'What is the reference? [canned-model: recall-reference]';
    const checks = [{ type: 'final_answer_equals' as const, name: 'Recalled', expected: 'Blue.' }];
    const recallTask = await platform.addTask({ question: recall, checks });
    const task = await platform.addTask({
      question: 'Reference is blue. [canned-model: ' + house.harness.name + '-save-reference]',
      laterSessions: [recall],
      checks,
    });
    expect((await platform.readTask(task)).sessions).toEqual([
      expect.anything(),
      { prompt: recall },
    ]);
    const trial = await platform.runTrial(task, 'House config');
    expect(trial.result).toBe('passed');
    const memory = (trial: TrialAnswer) =>
      lastAttempt(trial).trace.filter(
        (e) => e.type.startsWith('memory_') && e['source'] === 'MEMORY.md',
      );
    expect(memory(trial)).toMatchObject([
      { type: 'memory_loaded', session: 1, text: '' },
      { type: 'memory_written', session: 1, before: null, after: 'Reference is blue.' },
      { type: 'memory_loaded', session: 2, text: 'Reference is blue.' },
    ]);
    expect((await platform.runTrial(task, 'Two calls')).result).toBe('failed_out_of_budget');
    expect((await platform.runTrial(recallTask, 'House config')).result).toBe(
      'failed_wrong_result',
    );
    const seeded = await platform.runTrial(recallTask, 'Seeded');
    expect(seeded.result).toBe('passed');
    expect(memory(seeded)).toMatchObject([{ text: 'Reference is blue.' }]);
    const off = await platform.runTrial(recallTask, 'Disabled');
    expect(memory(off)).toEqual([]);
    expect(lastAttempt(off).output?.finalAnswer).toBe('Unknown.');
    const other = await make('profiles', {
      name: 'Other instructions',
      instructions: 'Check the label.',
      seedMemoryVersionId,
    });
    await config('Other profile', 'on_from_seed', 30, other);
    const changed = await platform.runTrial(recallTask, 'Other profile');
    expect(
      lastAttempt(seeded).trace.some((e) => String(e['text']).includes('Check the reference.')),
    ).toBe(true);
    expect(
      lastAttempt(changed).trace.some((e) => String(e['text']).includes('Check the label.')),
    ).toBe(true);
    const address = await start({
      baseline: 'Across trials',
      compared: ['House config'],
      main: [task],
      trialsPerTask: { main: 2, other: 1 },
    });
    await follow(address);
    const completed = await readTrials(address);
    const shared = completed.filter((t) => t.config.name === 'Across trials');
    const [first, second] = shared;
    if (!first || !second) throw new Error('Missing repeated trials');
    expect(timesOf(second).from).toBeGreaterThanOrEqual(timesOf(first).to);
    expect(memory(first)[0]?.['text']).toBe('Customer reference.');
    expect(memory(second)[0]?.['text']).toContain('Reference is blue.');
    expect(memory(second)[0]?.['text']).toBe(memory(first).at(-1)?.['text']);
    await expect
      .poll(async () => (await admin.call('GET', address + '/results')).body, { timeout: 30000 })
      .toMatchObject({
        countedAsFailures: {
          comparisons: [
            {
              verdict: 'no_verdict',
              stopped_by: [{ rule: 'shared_memory' }, { rule: 'too_few_main_tasks' }],
            },
          ],
        },
      });
    // Discard the proxy outage tests' two-fault pause before exercising eight attempts.
    await platform.restart({});
    const fault = await platform.addTask({
      question: '[canned-model: ' + house.harness.name + '-save-fault]',
      checks,
    });
    const retry = await start({
      baseline: 'Across trials',
      compared: ['House config'],
      main: [fault],
    });
    expect((await follow(retry)).at(-1)?.state).toBe('completed');
    const retried = (await readTrials(retry)).find((t) => t.config.name === 'Across trials');
    expect(
      retried?.attempts,
      JSON.stringify(
        retried?.attempts.map((a) => ({
          ending: a.ending,
          reason: a.reason,
          events: a.trace.map((e) => e.type),
        })),
      ),
    ).toHaveLength(4);
    for (const attempt of retried?.attempts ?? []) {
      expect(attempt.trace.find((e) => e.type === 'memory_loaded')).toMatchObject({
        text: 'Customer reference.',
      });
      expect(attempt.trace.find((e) => e.type === 'memory_written')?.['after']).toContain(
        'Attempt only.',
      );
    }
    for (const isolated of completed.filter((t) => t.config.name === 'House config'))
      expect(memory(isolated)[0]?.['text']).toBe('');
  },
);

test('memory and the step budget are checked by what each harness loaded and where it was stopped', async () => {
  const { admin, project } = platform;
  const root = '/api/projects/' + project;
  const house = configVersionListSchema
    .parse((await admin.call('GET', root + '/config-versions')).body)
    .find((v) => v.name === 'House config');
  if (!house) throw new Error('Missing House config');
  const make = async (path: string, body: Record<string, unknown>) => {
    const answer = await admin.call('POST', root + '/' + path, { ...body, reason: 'Evidence' });
    expect(answer.status).toBe(201);
    return z.object({ versionId: z.string() }).parse(answer.body).versionId;
  };
  const seedMemoryVersionId = await make('seed-memories', { name: 'Red', text: 'Orders are red.' });
  const profileVersionId = await make('profiles', {
    name: 'Evidence',
    instructions: 'Check the reference.',
    seedMemoryVersionId,
  });
  for (const [name, memoryMode, stepBudget] of [
    ['Evidence seeded', 'on_from_seed', 30],
    ['Evidence off', 'off', 30],
    ['Evidence two calls', 'on', 2],
  ])
    await make('configs', {
      name,
      harnessBuildId: house.harnessBuildId,
      modelEntryId: house.modelEntryId,
      settings: { memoryMode, stepBudget, profiles: { mode: 'named', profileVersionId } },
    });
  const task = await platform.addTask({
    question: 'Reference is blue. [canned-model: ' + house.harness.name + '-save-reference]',
    laterSessions: ['What is the reference? [canned-model: recall-reference]'],
    checks: [{ type: 'final_answer_equals', name: 'Recalled', expected: 'Blue.' }],
  });
  const checked = await start({
    baseline: 'Evidence seeded',
    compared: ['Evidence off', 'Evidence two calls'],
    main: [task],
  });
  await follow(checked);
  const { settings } = await readValidity(checked);
  expect(settings).toMatchObject({ scored: 3, matching: 3, modelUnchecked: 0, withoutEvidence: 0 });
  const memoryOf = settings?.configs.map((one) => one.settings.find((s) => s.setting === 'memory'));
  expect(memoryOf).toEqual([
    {
      setting: 'memory',
      requested: 'on_from_seed',
      applied: [{ value: 'text', trials: 1, matches: true }],
    },
    { setting: 'memory', requested: 'off', applied: [{ value: 'none', trials: 1, matches: true }] },
    { setting: 'memory', requested: 'on', applied: [{ value: 'empty', trials: 1, matches: true }] },
  ]);
  const stopped = settings?.configs[2];
  expect(stopped).toMatchObject({ mostSteps: 2, fewerStepsInTasks: false, differing: [] });
  expect(stopped?.settings).toContainEqual({
    setting: 'step_budget',
    requested: 2,
    applied: [{ value: 2, trials: 1, matches: true }],
  });
  expect(settings?.configs[0]?.settings).toContainEqual({
    setting: 'step_budget',
    requested: 30,
    applied: [],
  });
});

import {
  projectBudgetSchema,
  experimentProgressSchema,
} from '../src/experiments/options.schema.js';
test('agent calls reach the project budget during a run and the stream follows a raise', async () => {
  const { project, admin } = platform;
  const url = '/api/projects/' + project + '/budget';
  const set = (amountUsd: number | null) => admin.call('PUT', url, { amountUsd });
  const read = async () => projectBudgetSchema.parse((await admin.call('GET', url)).body);
  const before = await read();
  await set(before.spentUsd + 0.2);
  try {
    const address = await start({ main: ['Priced calls'], execution: { concurrentTrials: 1 } });
    const stream = admin.follow(address + '/progress/stream');
    try {
      const paused = (await follow(address)).at(-1);
      expect(paused?.pause?.reason).toBe('project_budget');
      await waitForCounts(address, ({ running }) => running === 0);
      expect(paused?.lock?.trials.waiting).toBe(1);
      const now = await read();
      expect(now.leftUsd).toBe(0);
      const agent = (b: typeof now) =>
        b.byPurpose.find((p) => p.purpose === 'agent')?.spentUsd ?? 0;
      expect(agent(now) - agent(before)).toBeCloseTo(0.3);
      const data = experimentProgressSchema.parse((await stream.next()).value?.data);
      expect(data).toMatchObject({
        state: 'paused',
        spendUsd: 0.3,
        counts: { waiting: 1, finished: 1 },
      });
      await set(now.spentUsd + 1);
      for await (const event of stream) {
        expect(JSON.stringify(event.data)).not.toMatch(/passRate|passed|failed/);
        if (experimentProgressSchema.parse(event.data).state === 'completed') break;
      }
      expect(await stateInList(address)).toBe('completed');
    } finally {
      await stream.return(undefined);
    }
  } finally {
    await set(null);
  }
});
