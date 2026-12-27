import { setTimeout } from 'node:timers/promises';
import { afterAll, beforeAll, expect, test } from 'vitest';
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
    if (Date.now() > deadline) throw new Error(`Not half way: ${await describe(trials)}`);
    await setTimeout(200);
  }
}

async function untilCompleted(address: string): Promise<ExperimentAnswer> {
  const deadline = Date.now() + 150_000;
  for (;;) {
    const experiment = await readExperiment(platform.admin, address);
    if (experiment.state === 'completed') return experiment;
    if (Date.now() > deadline) {
      throw new Error(`Not completed: ${await describe(await readTrials(address))}`);
    }
    await setTimeout(500);
  }
}

async function describe(trials: TrialAnswer[]): Promise<string> {
  const log = await platform.compose('logs', '--tail', '40', 'orchestrator');
  return `${JSON.stringify(trials.map(outcome))}\n${log}`;
}

/** Every trial of the plan is there once, and has exactly one result, that of its last attempt. */
function expectOneResultEach(experiment: ExperimentAnswer, trials: TrialAnswer[]): void {
  expect(experiment.lock?.trials).toEqual({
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
  const finished = before.filter(isOver);
  expect(finished.length).toBeGreaterThanOrEqual(2);
  expect(going.length).toBeGreaterThanOrEqual(2);
  expect(after.filter(({ id }) => finished.some((trial) => trial.id === id))).toEqual(finished);
  // Only the trial that lost its container was run again.
  const attempts = after.map((trial) => trial.attempts.length).sort();
  expect(attempts).toEqual([...Array<number>(TRIALS - 1).fill(1), 2]);
  await platform.waitUntilClean();
});
