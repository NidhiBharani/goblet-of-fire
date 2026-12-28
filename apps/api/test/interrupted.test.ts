import { setTimeout } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { configVersionListSchema } from '../src/configs/config.schema.js';
import { savedPair } from './platform.js';
import { limitsInForceSchema } from '../src/experiment-limits/experiment-limits.schema.js';
import {
  experimentTrialsSchema,
  type ExperimentAnswer,
} from '../src/experiments/experiment.schema.js';
import type { TrialAnswer } from '../src/trials/trial.schema.js';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { outcome, typesIn } from './trial-answers.js';
import { docker, WholePlatform } from './whole-platform.js';

/**
 * Platform checks: an experiment outlives whatever happens to the platform. All of it is read
 * through the API.
 */
let platform: WholePlatform;

beforeAll(async () => {
  platform = await WholePlatform.start({ CONCURRENT_TRIALS: '3' });
});

afterAll(async () => {
  try {
    await platform.waitUntilClean();
  } finally {
    await platform.stop();
  }
});

/** 2 configs x (2 main tasks x 2 trials + 1 other task x 2 trials) = 12 trials, and all pass. */
const plan = {
  baseline: null,
  compared: [],
  main: ['Recall 11, both models', 'Planted file and memory'],
  other: ['Short wait'],
  trialsPerTask: { main: 2, other: 2 },
};
const TRIALS = 12;
/**
 * Puts a round of quick trials first and then both rounds of Short wait, which takes 20 seconds. So
 * once the first have a result, the three places are all taken by trials that go on for a while.
 */
const SEED = 11;

async function start(draft = plan): Promise<string> {
  const address = await makeDraft(platform.admin, platform.project, draft);
  const root = '/api/projects/' + platform.project;
  const first = await savedPair(platform.admin, root, 'House model', 'Script tools');
  const second = await savedPair(platform.admin, root, 'Second model', 'Script tools');
  const selection = await platform.admin.call('POST', address + '/matrix', {
    modelConfigVersionIds: [first.modelConfigVersionId, second.modelConfigVersionId],
    harnessConfigVersionIds: [first.harnessConfigVersionId],
    settings: { stepBudget: [27] },
  });
  expect(selection).toMatchObject({ status: 201, body: { runs: 2 } });
  const answer = await platform.admin.call('POST', `${address}/start`, { seed: SEED });
  expect(answer).toMatchObject({ status: 202, body: { state: 'running' } });
  return address;
}

async function read(address: string): Promise<unknown> {
  const { status, body } = await platform.admin.call('GET', address);
  expect(status, address).toBe(200);
  return body;
}

/** Every trial of an experiment as its own route gives it, in the run order. */
async function readTrials(address: string): Promise<TrialAnswer[]> {
  const trials: TrialAnswer[] = [];
  for (const { id } of experimentTrialsSchema.parse(await read(`${address}/trials`))) {
    trials.push(await platform.readTrial(id));
  }
  return trials;
}

/**
 * What must read the same after the platform has stopped: each thing by its name, and how the API
 * gives it for an experiment. A ticket that stores something more adds it here.
 */
const KEPT: Record<string, (address: string) => Promise<unknown>> = {
  'the experiment with its locked plan': read,
  'the pinned configs': async (address) => read(address + '/config-versions'),
  'the verdicts': async (address) => read(`${address}/results`),
  'the statistical calibration': async (address) => read(`${address}/statistical-calibration`),
  'the experiment limit versions': async () => read('/api/experiment-limits/versions'),
  'the run order': async (address) => read(`${address}/trials`),
  'the run events': async (address) => read(`${address}/run-events`),
  // Each whole, as the API answers it: its attempts with their traces, model calls and changed
  // files, and its check results.
  'the trials': async (address) => {
    const trials: unknown[] = [];
    for (const { id } of experimentTrialsSchema.parse(await read(`${address}/trials`))) {
      trials.push(await read(`/api/projects/${platform.project}/trials/${id}`));
    }
    return trials;
  },
};

async function readKept(address: string): Promise<Record<string, unknown>> {
  const kept: Record<string, unknown> = {};
  for (const [name, readOne] of Object.entries(KEPT)) kept[name] = await readOne(address);
  return kept;
}

const isOver = ({ result }: TrialAnswer) => result !== null;

/** Whether the trial has begun its long wait, and so goes on for about 20 seconds more. */
const isWaitingLong = ({ result, attempts }: TrialAnswer) =>
  result === null &&
  attempts.some((attempt) => typesIn(attempt).filter((type) => type === 'tool_call').length === 2);

/** Waits until some trials of an experiment have a result and others are sure to go on for a while. */
async function untilHalfWay(address: string): Promise<void> {
  const deadline = Date.now() + 90_000;
  for (;;) {
    const trials = await readTrials(address);
    if (trials.filter(isOver).length >= 2 && trials.filter(isWaitingLong).length === 3) return;
    if (Date.now() > deadline) throw new Error(`Not half way: ${await explain(trials)}`);
    await setTimeout(200);
  }
}

async function untilCompleted(address: string): Promise<ExperimentAnswer> {
  const deadline = Date.now() + 150_000;
  for (;;) {
    const experiment = await readExperiment(platform.admin, address);
    if (experiment.state === 'completed') return experiment;
    if (Date.now() > deadline) {
      throw new Error(`Not completed: ${await explain(await readTrials(address))}`);
    }
    await setTimeout(500);
  }
}

async function explain(trials: TrialAnswer[]): Promise<string> {
  const log = await platform.compose('logs', '--tail', '40', 'orchestrator');
  return `${JSON.stringify(trials.map(outcome))}\n${log}`;
}

/** Every trial of the plan is there once, and has exactly one result, that of its last attempt. */
function expectOneResultEach(experiment: ExperimentAnswer, trials: TrialAnswer[]): void {
  expect(experiment.lock?.trials).toMatchObject({
    finished: TRIALS,
    running: 0,
    waiting: 0,
    notScored: 0,
  });
  const planned = trials.map(
    ({ config, task, index }) => `${config.name}: ${task.name} ${String(index)}`,
  );
  expect(new Set(planned).size).toBe(TRIALS);
  expect(trials).toHaveLength(TRIALS);
  for (const { result, attempts } of trials) {
    expect(result).toBe('passed');
    const endings = attempts.map(({ ending }) => ending);
    expect(endings.pop()).toBe('passed');
    // Whatever came before it was a fault of the platform, which is no trial result.
    for (const ending of endings) expect(ending).toBe('not_scored_container_fault');
  }
}

/** Each trial keeps its place and evidence. A finished trial never changes again. */
function expectKept(before: TrialAnswer[], after: TrialAnswer[]): void {
  expect(before.filter(isOver).length).toBeGreaterThanOrEqual(2);
  expect(after.map(({ id }) => id)).toEqual(before.map(({ id }) => id));
  before.forEach((trial, index) => {
    if (isOver(trial)) expect(after[index]).toEqual(trial);
    for (const { number, startedAt, trace } of trial.attempts) {
      const kept = after[index]?.attempts[number - 1];
      expect(kept).toMatchObject({ number, startedAt });
      expect(kept?.trace.slice(0, trace.length)).toEqual(trace);
    }
  });
}

test('an experiment whose orchestrator is killed carries on, and no trial is lost or counted twice', async () => {
  const address = await start();
  await untilHalfWay(address);

  await platform.compose('kill', '--signal', 'KILL', 'orchestrator');
  const before = await readTrials(address);
  const going = await platform.trialContainers();
  // One of the containers is lost as well. The others go on without the orchestrator.
  const [lost = ''] = going;
  await docker(['rm', '--force', '--volumes', lost]);
  await platform.compose('start', 'orchestrator');
  const experiment = await untilCompleted(address);

  const after = await readTrials(address);
  expectOneResultEach(experiment, after);
  expectKept(before, after);
  expect(going).toHaveLength(3);
  // Only the trial that lost its container was run again.
  const attempts = after.map((trial) => trial.attempts.length).sort();
  expect(attempts).toEqual([...Array<number>(TRIALS - 1).fill(1), 2]);
  const retried = after.find((trial) => trial.attempts.length === 2);
  expect(retried?.attempts).toMatchObject([
    { number: 1, ending: 'not_scored_container_fault', reason: 'The container is gone.' },
    { number: 2, ending: 'passed' },
  ]);
  expect(before.filter(isWaitingLong).map(({ id }) => id)).toContain(retried?.id);
  await platform.waitUntilClean();
});

test('a pause survives an orchestrator restart and no trial starts until resume', async () => {
  const small = { main: ['Recall 11, both models'] };
  const { admin, project } = platform;
  const address = await makeDraft(admin, project, small);
  await platform.compose('kill', '--signal', 'KILL', 'orchestrator');
  // Pause before the dispatcher can hand over any of the trials.
  try {
    expect((await admin.call('POST', `${address}/start`)).status).toBe(202);
    expect(await admin.call('POST', `${address}/pause`)).toMatchObject({
      status: 200,
      body: { state: 'paused', pause: { by: 'Mara' } },
    });
  } finally {
    await platform.compose('start', 'orchestrator');
  }

  // A second experiment proves the dispatcher is serving waiting trials again.
  const other = await makeDraft(admin, project, small);
  expect((await admin.call('POST', `${other}/start`)).status).toBe(202);
  await untilCompleted(other);
  expect(await read(address)).toMatchObject({
    state: 'paused',
    pause: { by: 'Mara' },
    lock: { trials: { finished: 0, running: 0, waiting: 2 } },
  });
  const waiting = { state: 'planned', result: null, attempts: [] };
  expect(await readTrials(address)).toMatchObject([waiting, waiting]);

  expect((await admin.call('POST', `${address}/resume`)).status).toBe(200);
  await untilCompleted(address);
  const passed = { result: 'passed', attempts: [{ number: 1, ending: 'passed' }] };
  expect(await readTrials(address)).toMatchObject([passed, passed]);
  await platform.waitUntilClean();
});

test('a model disabled after lock blocks new attempts until its approval', async () => {
  const { admin, project } = platform;
  const address = await makeDraft(admin, project, {
    baseline: null,
    compared: [],
    main: ['Recall 11, both models'],
  });
  const pair = await savedPair(admin, '/api/projects/' + project);
  expect(
    (
      await admin.call('POST', address + '/matrix', {
        modelConfigVersionIds: [pair.modelConfigVersionId],
        harnessConfigVersionIds: [pair.harnessConfigVersionId],
        settings: { stepBudget: [10, 20] },
      })
    ).status,
  ).toBe(201);
  const [config] = configVersionListSchema.parse(await read(address + '/config-versions'));
  if (!config) throw new Error('Missing matrix snapshot');
  const model = '/api/model-entries/' + config.modelEntryId;
  await platform.compose('kill', '--signal', 'KILL', 'orchestrator');
  try {
    expect((await admin.call('POST', address + '/start')).status).toBe(202);
    expect((await admin.call('POST', model + '/disable', {})).status).toBe(201);
  } finally {
    await platform.compose('start', 'orchestrator');
  }
  const disabledReason: unknown = expect.stringMatching(/disabled.*new experiment/i);
  try {
    await vi.waitFor(
      async () => {
        expect(await read(address)).toMatchObject({
          state: 'paused',
          pause: {
            reason: 'config unavailable',
            detail: disabledReason,
          },
          lock: { trials: { finished: 0, running: 0, waiting: 2 } },
        });
      },
      { timeout: 15000, interval: 400 },
    );
    expect(await readTrials(address)).toMatchObject([{ attempts: [] }, { attempts: [] }]);
  } finally {
    await admin.call('POST', model + '/approve', {});
  }
  expect((await admin.call('POST', address + '/resume')).status).toBe(200);
  await untilCompleted(address);
  expect(await readTrials(address)).toMatchObject([{ result: 'passed' }, { result: 'passed' }]);
});

/** That the trials hold something of each kind that is compared, so that no check passes on nothing. */
function expectEvidence(trials: TrialAnswer[]): void {
  for (const { attempts, checkResults, totals } of trials) {
    expect(attempts.flatMap(typesIn)).toContain('model_call');
    expect(checkResults).not.toHaveLength(0);
    expect(totals.modelCalls).toBeGreaterThan(0);
  }
  const changed = trials.flatMap(({ attempts }) =>
    attempts.flatMap(({ output }) => output?.changedFiles.map(({ path }) => path) ?? []),
  );
  // One for each trial of the task that writes it.
  expect(changed).toEqual(Array<string>(2).fill('planted.txt'));
}

describe('with a completed experiment', () => {
  let completed: string;
  let kept: Record<string, unknown>;

  beforeAll(async () => {
    const limitsAddress = '/api/experiment-limits';
    const { limits } = limitsInForceSchema.parse(await read(limitsAddress));
    for (const concurrentTrials of [7, 6]) {
      const saved = await platform.admin.call('POST', limitsAddress, {
        ...limits,
        concurrentTrials,
      });
      expect(saved.status).toBe(201);
    }

    // Ten gains and one failure awaiting diagnosis on both sides. Leaving it out puts
    // the unscored share over 5%. The other task keeps the changed files in this check.
    completed = await start({
      ...plan,
      main: [
        ...Array.from(
          { length: 10 },
          (_, index) => `Recall ${String(index + 1).padStart(2, '0')}, second model only`,
        ),
        'Slow check',
      ],
      other: ['Planted file and memory'],
      trialsPerTask: { main: 1, other: 1 },
    });
    await untilCompleted(completed);
    expectEvidence(await readTrials(completed));
    // Both calculations may finish after the last trial. Never snapshot a pending answer.
    for (const [path, state] of [
      ['results', 'worked out'],
      ['statistical-calibration', 'worked_out'],
    ] as const) {
      await vi.waitFor(
        async () => {
          expect(await read(`${completed}/${path}`)).toMatchObject({ state });
        },
        { timeout: 90000, interval: 500 },
      );
    }
    kept = await readKept(completed);
    const pins = configVersionListSchema.parse(kept['the pinned configs']);
    expect(pins).toHaveLength(2);
    for (const pin of pins) {
      expect(pin.modelConfigVersionId).toBeTruthy();
      expect(pin.modelEntryVersionId).toBeTruthy();
      expect(pin.harnessConfigVersionId).toBeTruthy();
      expect(pin.harnessSettings?.stepBudget).toBe(27);
    }
    const method = { seed: SEED, test: 'paired_permutation', correction: 'holm', comparisons: 1 };
    expect(kept['the verdicts']).toMatchObject({
      awaitingDiagnosis: 2,
      countedAsFailures: { method, comparisons: [{ verdict: 'better' }] },
      leftOut: { method, comparisons: [{ verdict: 'no_verdict' }] },
    });
    expect(kept['the statistical calibration']).toMatchObject({
      state: 'worked_out',
      request: { seed: SEED, tasks: 11, trials: 1 },
    });
    expect(kept['the experiment limit versions']).toMatchObject([
      { number: 1, saved: { by: null }, limits: { concurrentTrials: 8 } },
      { number: 2, saved: { by: 'Mara' }, limits: { concurrentTrials: 7 } },
      { number: 3, saved: { by: 'Mara' }, limits: { concurrentTrials: 6 } },
    ]);
    expect(kept['the run events']).toMatchObject([{ type: 'started' }, { type: 'completed' }]);
  });

  test('stopping and starting the stack loses nothing, and what was running carries on', async () => {
    const running = await start();
    await untilHalfWay(running);

    const before = await readTrials(running);
    await platform.stopStack();
    await platform.startStack();

    expect(await readKept(completed)).toEqual(kept);
    const experiment = await untilCompleted(running);
    const after = await readTrials(running);
    expectOneResultEach(experiment, after);
    expectKept(before, after);
    await platform.waitUntilClean();
  }, 300_000);

  test('rebuilding the images and running the migrations again loses nothing', async () => {
    await platform.removeImages();
    await platform.startStack('--build');

    // From the container that ran them this time: the earlier one is gone.
    expect(await platform.compose('logs', '--no-log-prefix', 'migrate')).toContain(
      'No pending migrations to apply.',
    );
    expect(await readKept(completed)).toEqual(kept);
  }, 400_000);
});
