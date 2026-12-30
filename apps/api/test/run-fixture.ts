import { afterAll, beforeAll } from 'vitest';
import { z } from 'zod';
import {
  experimentTrialsSchema,
  type ExperimentAnswer,
} from '../src/experiments/experiment.schema.js';
import { runEventsSchema, type RunEvent } from '../src/experiments/run-event.schema.js';
import { validitySchema, type Validity } from '../src/experiments/validity.schema.js';
import type { TrialAnswer } from '../src/trials/trial.schema.js';
import { readExperiment, startPlan, type NamedPlan } from './experiment-drafts.js';
import { lastAttempt } from './trial-answers.js';
import { WholePlatform } from './whole-platform.js';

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

afterAll(() => platform.stopClean());

const listSchema = z.array(z.object({ id: z.string(), name: z.string(), state: z.string() }));

export async function stateInList(address: string): Promise<string | undefined> {
  const { body } = await platform.admin.call(
    'GET',
    `/api/projects/${platform.project}/experiments`,
  );
  return listSchema.parse(body).find(({ id }) => address.endsWith(id))?.state;
}

export async function start(plan: NamedPlan, seed?: number): Promise<string> {
  return startPlan(platform.admin, platform.project, plan, seed);
}

/** Follows an experiment until it is no longer Running, and gives every reading of it on the way. */
export async function follow(address: string, look: () => Promise<void> = async () => {}) {
  const readings: ExperimentAnswer[] = [];
  return platform.waitFor(
    () => `the experiment to end, and its lock is ${JSON.stringify(readings.at(-1)?.lock)}`,
    async () => {
      const experiment = await readExperiment(platform.admin, address);
      readings.push(experiment);
      if (experiment.state !== 'running') return readings;
      await look();
      return undefined;
    },
    170,
    100,
  );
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
  return runEventsSchema.parse(await platform.admin.read('GET', `${address}/run-events`));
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
  return { from: Date.parse(startedAt), to: Date.parse(trace.at(-1)?.time ?? '') };
}

/** Waits until the trials of an experiment stand like this. */
export async function waitForCounts(
  address: string,
  until: (trials: NonNullable<ExperimentAnswer['lock']>['trials']) => boolean,
): Promise<ExperimentAnswer> {
  let lock: ExperimentAnswer['lock'] = null;
  return platform.waitFor(
    () => `other counts of trials than in ${JSON.stringify(lock)}`,
    async () => {
      const experiment = await readExperiment(platform.admin, address);
      ({ lock } = experiment);
      return lock && until(lock.trials) ? experiment : undefined;
    },
    90,
    100,
  );
}
