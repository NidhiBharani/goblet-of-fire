import type { ComparisonOutcome } from '@goblet/contracts';
import { afterAll, beforeAll, expect, vi } from 'vitest';
import { experimentListSchema } from '../src/experiments/experiment.schema.js';
import { resultsSchema, type Results } from '../src/experiments/results.schema.js';
import { recallTasks, startPlan, type NamedPlan } from './experiment-drafts.js';
import { WholePlatform } from './whole-platform.js';

// A repeat can wait for two complete experiments, each with a four-minute deadline.
vi.setConfig({ testTimeout: 600_000 });

export let platform: WholePlatform;

beforeAll(async () => {
  platform = await WholePlatform.start();
});

afterAll(() => platform.stopClean());

export async function start(plan: NamedPlan): Promise<string> {
  return startPlan(platform.admin, platform.project, plan, 7);
}

export async function listed(address: string, query = '') {
  const list = address.slice(0, address.lastIndexOf('/'));
  return experimentListSchema
    .parse(await platform.admin.read('GET', list + query))
    .find(({ id }) => address.endsWith(id));
}

export async function readResults(address: string): Promise<Results> {
  const body = await platform.admin.ok(200, 'GET', `${address}/results`);
  return resultsSchema.parse(body);
}

/** An experiment here can take minutes. */
export async function waitFor<T>(what: string, read: () => Promise<T | undefined>): Promise<T> {
  return platform.waitFor(what, read, 480, 500);
}

export async function waitForResults(address: string) {
  return waitFor('the results', async () => {
    const results = await readResults(address);
    return results.state === 'worked out' ? results : undefined;
  });
}

/** The comparison of the plan's nth compared config. */
export function nth(comparisons: ComparisonOutcome[], index: number): ComparisonOutcome {
  const outcome = comparisons[index];
  if (!outcome) throw new Error(`There is no comparison ${String(index)}`);
  return outcome;
}

export const recall = recallTasks(10);

export const anyNumberValue: unknown = expect.any(Number);
