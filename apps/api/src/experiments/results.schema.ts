import { isComparisonResult, type ComparisonResult } from '@goblet/contracts';
import { z } from 'zod';
import { comparisonSchema } from './review-plan.js';

const comparisonResultSchema = z.custom<ComparisonResult>(
  isComparisonResult,
  'This is no comparison result',
);

const forms = {
  /** How many trials are Failed: awaiting diagnosis (ADR-0011). */
  awaitingDiagnosis: z.number(),
  /** With those trials counted as failures. Its verdicts are the recorded ones. */
  countedAsFailures: comparisonResultSchema,
  /** With those trials treated as not scored. */
  leftOut: comparisonResultSchema,
};

/**
 * What `GET /api/projects/:projectId/experiments/:experimentId/results` answers. Every figure is one
 * the grading service gave: a config is named by its config version's id, a task by its task version's.
 */
export const resultsSchema = z.discriminatedUnion('state', [
  /** Nothing about results is given before every trial has ended. */
  z.strictObject({ state: z.literal('trials not ended') }),
  z.strictObject({ state: z.literal('being worked out') }),
  z.strictObject({
    state: z.literal('worked out'),
    ...forms,
  }),
]);
export type Results = z.infer<typeof resultsSchema>;
export type ResultsWorkedOut = Extract<Results, { state: 'worked out' }>;

/** The two compared config versions, in the order chosen for this view. */
export const exploratoryPairSchema = z.strictObject({
  baselineId: z.guid().toLowerCase(),
  configVersionId: z.guid().toLowerCase(),
});
export type ExploratoryPair = z.infer<typeof exploratoryPairSchema>;

/** What GET .../results/exploratory answers. Neither form carries a verdict. */
export const exploratoryResultsSchema = z.strictObject({
  ...forms,
  exploratory: z.literal(true),
  baselineId: z.string(),
  comparison: comparisonSchema,
});
export type ExploratoryResults = z.infer<typeof exploratoryResultsSchema>;
