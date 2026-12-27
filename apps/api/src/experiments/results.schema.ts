import { isComparisonResult, type ComparisonResult } from '@goblet/contracts';
import { z } from 'zod';

const comparisonResultSchema = z.custom<ComparisonResult>(
  isComparisonResult,
  'This is no comparison result',
);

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
    /** How many trials are Failed: awaiting diagnosis (ADR-0011). */
    awaitingDiagnosis: z.number(),
    /** With those trials counted as failures. Its verdicts are the recorded ones. */
    countedAsFailures: comparisonResultSchema,
    /** With those trials treated as not scored. */
    leftOut: comparisonResultSchema,
  }),
]);
export type Results = z.infer<typeof resultsSchema>;
export type ResultsWorkedOut = Extract<Results, { state: 'worked out' }>;
