import {
  isStatisticalCalibrationRequest,
  type StatisticalCalibrationRequest,
  type TrueEffect,
} from '@goblet/contracts';
import { plannedComparisons, plannedPairs, type Plan } from './plan.js';

/**
 * No effect, a large, a medium and a small one, as the simulated power table of
 * docs/prd/run-size.md has them for 12 main tasks. The table does not say at which pass rate it
 * tried no effect. At 50% a pass rate varies most.
 */
const TRUE_EFFECTS: [TrueEffect, ...TrueEffect[]] = [
  { baseline_pass_rate: 0.5, config_pass_rate: 0.5 },
  { baseline_pass_rate: 0.2, config_pass_rate: 0.8 },
  { baseline_pass_rate: 0.4, config_pass_rate: 0.8 },
  { baseline_pass_rate: 0.5, config_pass_rate: 0.75 },
];
/** As in that table, which has every task at the stated pass rates. */
const RUNS = 1_500;
const VARIATION_BETWEEN_TASKS = 0;

/** What the grading service is asked about a plan that is locked with this seed. */
export function designOf(plan: Plan, seed: number): StatisticalCalibrationRequest {
  const { tasks, trialsPerTask, analysis } = plan;
  return {
    tasks: tasks.filter(({ main }) => main).length,
    trials: trialsPerTask.main,
    comparisons: plannedComparisons(plan),
    ...(plan.comparisons?.length && {
      pairs: plannedPairs(plan).map(({ referenceId, configVersionId }) => ({
        reference: referenceId,
        config: configVersionId,
      })),
    }),
    effects: TRUE_EFFECTS,
    variation: VARIATION_BETWEEN_TASKS,
    level: analysis.confidenceLevel / 100,
    runs: RUNS,
    seed,
  };
}

/** Whether the grading service takes a design of this size. */
export function isWithinLimits(request: StatisticalCalibrationRequest): boolean {
  return isStatisticalCalibrationRequest(request);
}
