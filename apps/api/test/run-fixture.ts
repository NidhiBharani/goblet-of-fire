import { setTimeout } from 'node:timers/promises';
import { afterAll, beforeAll, expect } from 'vitest';
import { z } from 'zod';
import {
  experimentTrialsSchema,
  type ExperimentAnswer,
} from '../src/experiments/experiment.schema.js';
import { runEventsSchema, type RunEvent } from '../src/experiments/run-event.schema.js';
import { validitySchema, type Validity } from '../src/experiments/validity.schema.js';
import type { TrialAnswer } from '../src/trials/trial.schema.js';
import { makeDraft, readExperiment, type NamedPlan } from './experiment-drafts.js';
import { lastAttempt } from './trial-answers.js';
import { WholePlatform } from './whole-platform.js';

import { record } from './test-clock.js';

/** Fewer than a round of these experiments holds trials, so that some always have to wait. */
export const PLACES = 3;

export let platform: WholePlatform;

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

export async function stateInList(address: string): Promise<string | undefined> {
  const { body } = await platform.admin.call(
    'GET',
    `/api/projects/${platform.project}/experiments`,
  );
  return listSchema.parse(body).find(({ id }) => address.endsWith(id))?.state;
}

export async function start(plan: NamedPlan, seed?: number): Promise<string> {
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
export async function follow(address: string, look: () => Promise<void> = async () => {}) {
  const since = performance.now();
  try {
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
  } finally {
    record('wait', since, performance.now());
  }
}

/** Every trial of an experiment as its own route gives it, in the run order. */
export async function readTrials(address: string): Promise<TrialAnswer[]> {
  const { body } = await platform.admin.call('GET', `${address}/trials`);
  const trials: TrialAnswer[] = [];
  for (const { id } of experimentTrialsSchema.parse(body))
    trials.push(await platform.readTrial(id));
  return trials;
}

export async function readEvents(address: string): Promise<RunEvent[]> {
  return runEventsSchema.parse((await platform.admin.call('GET', `${address}/run-events`)).body);
}

/** When the first attempt of each trial started, the earliest first. */
export function startsOf(trials: TrialAnswer[]): number[] {
  return trials
    .map(({ attempts }) => Date.parse(attempts[0]?.startedAt ?? ''))
    .sort((a, b) => a - b);
}

export async function readValidity(address: string): Promise<Validity> {
  const { body } = await platform.admin.call('GET', `${address}/validity`);
  return validitySchema.parse(body);
}

/** When a trial's last attempt started and when its trace ends. */
export function timesOf(trial: TrialAnswer): { from: number; to: number } {
  const { startedAt, trace } = lastAttempt(trial);
  return { from: Date.parse(startedAt ?? ''), to: Date.parse(trace.at(-1)?.time ?? '') };
}

/** Waits until the trials of an experiment stand like this. */
export async function waitForCounts(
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
