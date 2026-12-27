import { setTimeout } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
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

async function start(): Promise<string> {
  const address = await makeDraft(platform.admin, platform.project, plan);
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
  'the run order': async (address) => read(`${address}/trials`),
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
    if (trials.filter(isOver).length >= 2 && trials.filter(isWaitingLong).length >= 2) return;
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

/** The trials that had a result before have the same one after, with the same attempts. */
function expectKept(before: TrialAnswer[], after: TrialAnswer[]): void {
  const finished = before.filter(isOver);
  expect(finished.length).toBeGreaterThanOrEqual(2);
  expect(after.filter(({ id }) => finished.some((trial) => trial.id === id))).toEqual(finished);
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
  expect(going.length).toBeGreaterThanOrEqual(2);
  // Only the trial that lost its container was run again.
  const attempts = after.map((trial) => trial.attempts.length).sort();
  expect(attempts).toEqual([...Array<number>(TRIALS - 1).fill(1), 2]);
  await platform.waitUntilClean();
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
  expect(changed).toEqual(Array<string>(4).fill('planted.txt'));
}

describe('with a completed experiment', () => {
  let completed: string;
  let kept: Record<string, unknown>;

  beforeAll(async () => {
    completed = await start();
    await untilCompleted(completed);
    expectEvidence(await readTrials(completed));
    kept = await readKept(completed);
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
