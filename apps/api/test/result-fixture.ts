import { record } from './test-clock.js';
import { setTimeout } from 'node:timers/promises';
import type { ComparisonOutcome } from '@goblet/contracts';
import { afterAll, beforeAll, expect, vi } from 'vitest';
import { experimentListSchema } from '../src/experiments/experiment.schema.js';
import { resultsSchema, type Results } from '../src/experiments/results.schema.js';
import { makeDraft, type NamedPlan } from './experiment-drafts.js';
import { WholePlatform } from './whole-platform.js';

// A repeat can wait for two complete experiments, each with a four-minute deadline.
vi.setConfig({ testTimeout: 600_000 });

export let platform: WholePlatform;

beforeAll(async () => {
  platform = await WholePlatform.start();
});

afterAll(async () => {
  try {
    await platform.waitUntilClean();
  } finally {
    await platform.stop();
  }
});

export async function start(plan: NamedPlan): Promise<string> {
  const scripted = [...plan.main, ...(plan.other ?? [])].some((name) =>
    ['Harness crash', 'Long wait', 'Short wait'].includes(name),
  );
  const address = await makeDraft(
    platform.admin,
    platform.project,
    scripted ? { ...plan, baseline: 'Script tools', compared: ['Script comparison'] } : plan,
  );
  expect((await platform.admin.call('POST', `${address}/start`, { seed: 7 })).status).toBe(202);
  return address;
}

export async function listed(address: string, query = '') {
  const list = address.slice(0, address.lastIndexOf('/'));
  return experimentListSchema
    .parse((await platform.admin.call('GET', list + query)).body)
    .find(({ id }) => address.endsWith(id));
}

export async function readResults(address: string): Promise<Results> {
  const { status, body } = await platform.admin.call('GET', `${address}/results`);
  expect(status).toBe(200);
  return resultsSchema.parse(body);
}

export async function waitFor<T>(what: string, read: () => Promise<T | undefined>): Promise<T> {
  const since = performance.now();
  try {
    const deadline = Date.now() + 240_000;
    for (;;) {
      const found = await read();
      if (found !== undefined) return found;
      if (Date.now() > deadline) {
        const log = await platform.compose('logs', '--tail', '40', 'orchestrator');
        throw new Error(`Still waiting for ${what}\n${log}`);
      }
      await setTimeout(500);
    }
  } finally {
    record('wait', since, performance.now());
  }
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

/** The first model fails them and the second passes them. */
export const recall = Array.from(
  { length: 10 },
  (_, index) => `Recall ${String(index + 1).padStart(2, '0')}, second model only`,
);

export const anyNumberValue: unknown = expect.any(Number);
