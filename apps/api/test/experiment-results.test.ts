import { setTimeout } from 'node:timers/promises';
import type { ComparisonOutcome } from '@goblet/contracts';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { resultsSchema, type Results } from '../src/experiments/results.schema.js';
import { makeDraft, readExperiment, type NamedPlan } from './experiment-drafts.js';
import { WholePlatform } from './whole-platform.js';

let platform: WholePlatform;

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

async function start(plan: NamedPlan): Promise<string> {
  const address = await makeDraft(platform.admin, platform.project, plan);
  expect((await platform.admin.call('POST', `${address}/start`, { seed: 7 })).status).toBe(202);
  return address;
}

async function readResults(address: string): Promise<Results> {
  const { status, body } = await platform.admin.call('GET', `${address}/results`);
  expect(status).toBe(200);
  return resultsSchema.parse(body);
}

async function waitFor<T>(what: string, read: () => Promise<T | undefined>): Promise<T> {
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
}

async function waitForResults(address: string) {
  return waitFor('the results', async () => {
    const results = await readResults(address);
    return results.state === 'worked out' ? results : undefined;
  });
}

/** The comparison of the plan's nth compared config. */
function nth(comparisons: ComparisonOutcome[], index: number): ComparisonOutcome {
  const outcome = comparisons[index];
  if (!outcome) throw new Error(`There is no comparison ${String(index)}`);
  return outcome;
}

/** The first model fails them and the second passes them. */
const recall = Array.from(
  { length: 10 },
  (_, index) => `Recall ${String(index + 1).padStart(2, '0')}, second model only`,
);

test('a completed experiment has a verdict for each planned comparison, with awaiting diagnosis counted and left out', async () => {
  // Every trial of Slow check is Failed: awaiting diagnosis.
  const address = await start({
    main: [...recall, 'Slow check'],
    compared: ['Second model', 'Second build'],
    analysis: { minimumDifference: 30 },
  });
  // Nothing about results is given while it runs.
  expect((await platform.admin.call('GET', `${address}/results`)).body).toEqual({
    state: 'trials not ended',
  });

  const { countedAsFailures, leftOut, awaitingDiagnosis } = await waitForResults(address);
  const { plan, state } = await readExperiment(platform.admin, address);
  expect(state).toBe('completed');
  // One trial of each of the three configs.
  expect(awaitingDiagnosis).toBe(3);

  expect(countedAsFailures.method).toEqual({
    test: 'paired_permutation',
    correction: 'holm',
    comparisons: 2,
    resamples: 10_000,
    seed: 7,
  });
  expect(countedAsFailures.comparisons.map(({ config }) => config)).toEqual(
    plan.compared.map(({ configVersionId }) => configVersionId),
  );
  // The differences are +1 ten times and 0 once: only the arrangements with all ten signs alike are
  // as far from zero, 2 x 2 of 2^11, so p = 4 / 2048. Holm doubles the smaller of two.
  const better = nth(countedAsFailures.comparisons, 0);
  expect(better).toMatchObject({ verdict: 'better', stopped_by: [] });
  expect(better.main_tasks).toMatchObject({
    tasks: 11,
    baseline_pass_rate: 0,
    failed_trials: { baseline: { failed: 11, scored: 11 }, config: { failed: 1, scored: 11 } },
    interval: { level: 0.975 },
  });
  expect(better.main_tasks?.config_pass_rate).toBeCloseTo(10 / 11);
  expect(better.main_tasks?.points).toBeCloseTo(1000 / 11);
  expect(better.main_tasks?.p_value).toBeCloseTo(4 / 2048);
  expect(better.main_tasks?.corrected_p_value).toBeCloseTo(8 / 2048);
  // Both builds fail every task, so the interval is 3 / 11 = 27.3 points: inside the 30 planned.
  const same = nth(countedAsFailures.comparisons, 1);
  expect(same).toMatchObject({ verdict: 'same', main_tasks: { points: 0, p_value: 1 } });
  expect(same.main_tasks?.interval.high).toBeCloseTo(3 / 11);

  // Without Slow check there are ten tasks, and 1 of the 11 trials of each config is missing: 9.1%,
  // over the default maximum of 5%.
  expect(leftOut.method).toEqual(countedAsFailures.method);
  expect(nth(leftOut.comparisons, 0)).toMatchObject({
    verdict: 'no_verdict',
    stopped_by: [
      { rule: 'too_many_unscored', config: plan.baselineId, unscored: 1, trials: 11 },
      { rule: 'too_many_unscored', config: plan.compared[0]?.configVersionId, maximum: 0.05 },
    ],
    main_tasks: { tasks: 10, baseline_pass_rate: 0, config_pass_rate: 1 },
  });

  // What was stored is what is read, each time.
  expect(await waitForResults(address)).toEqual({
    state: 'worked out',
    awaitingDiagnosis,
    countedAsFailures,
    leftOut,
  });
});
