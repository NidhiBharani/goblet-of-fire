import { readMail } from './inbox.js';
import { adminEmail } from './platform.js';
import { expect, test } from 'vitest';
import { adapterListSchema } from '../src/adapters/adapter.schema.js';
import { configVersionListSchema } from '../src/configs/config.schema.js';
import { madeExperimentSchema } from '../src/experiments/experiment.schema.js';
import { taskResultsSchema } from '../src/experiments/results.schema.js';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { fourAttempts, lastAttempt, oneAttempt, outcome } from './trial-answers.js';
import {
  PLACES,
  platform,
  start,
  follow,
  readTrials,
  readEvents,
  stateInList,
  timesOf,
  readValidity,
} from './run-fixture.js';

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
    ['gpt-6-luna', 'mistral-5-nano'].map((model) => {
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
