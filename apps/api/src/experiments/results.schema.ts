import {
  modelConfigVersionSchema,
  harnessConfigVersionSchema,
  newModelConfigSchema,
  newHarnessConfigSchema,
} from '../configs/config.schema.js';
import { reviewsSchema, labelSchema } from '../reviews/label.schema.js';
import { excludedSchema, changesSchema } from '../judge/judge.schema.js';
import { isComparisonResult, type ComparisonResult } from '@goblet/contracts';
import { z } from 'zod';
import { trialResultSchema, trialSchema } from '../trials/trial.schema.js';
import { estimateSchema } from './estimate.js';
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
    demo: z.boolean().optional(),
    demoSource: z.string().optional(),
    recordedAtScore: z.object(forms).optional(),
    revised: z.object({ why: z.string(), at: z.string().nullable(), ...forms }).nullable(),
    reviews: reviewsSchema,
    scoreVersion: z.number().optional(),
    excluded: excludedSchema.optional(),
    changes: changesSchema.optional(),
    limitations: z.array(z.string()).optional(),
    judgeModelEntryId: z.string().nullable().optional(),
    realModel: z.string().nullable().optional(),
    taskSetVersionId: z.string().nullable(),
    taskSetName: z.string().nullable(),
    taskSetNumber: z.number().nullable(),
    incompleteReviewIds: z.array(z.string()),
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
  reviews: reviewsSchema,
  baselineId: z.string(),
  comparison: comparisonSchema,
});
export type ExploratoryResults = z.infer<typeof exploratoryResultsSchema>;

export const saveEvaluatedSchema = z
  .strictObject({
    configVersionId: z.guid().toLowerCase(),
    modelName: newModelConfigSchema.shape.name.optional(),
    harnessName: newHarnessConfigSchema.shape.name.optional(),
    reason: newModelConfigSchema.shape.reason,
  })
  .refine(
    ({ modelName, harnessName }) => modelName || harnessName,
    'Choose at least one config to save.',
  );
export type SaveEvaluated = z.infer<typeof saveEvaluatedSchema>;

export const savedConfigsSchema = z.object({
  model: modelConfigVersionSchema.optional(),
  harness: harnessConfigVersionSchema.optional(),
});
export type SavedConfigs = z.infer<typeof savedConfigsSchema>;

const taskFiguresSchema = z.object({
  passed: z.number(),
  scored: z.number(),
  notScored: z.number(),
  durationMs: z.number().nullable(),
  tokens: z.number().nullable(),
  costUsd: z.number().nullable(),
});

/** The evidence for a task, shared by the two forms and by exploratory pairs. Each form
 * has counts and totals, while pass rates and changes stay in the chosen comparison. */
export const taskResultsSchema = z.array(
  z.object({
    taskVersionId: z.string(),
    review: labelSchema,
    name: z.string(),
    configs: z.array(
      z.object({
        configVersionId: z.string(),
        config: trialSchema.shape.config.pick({
          versionId: true,
          name: true,
          number: true,
          modelConfigVersionId: true,
          harnessConfigVersionId: true,
        }),
        countedAsFailures: taskFiguresSchema,
        leftOut: taskFiguresSchema,
        notScored: z.number(),
        awaitingDiagnosis: z.number(),
        trials: z.array(
          z.object({
            id: z.string(),
            index: z.number(),
            place: z.number(),
            result: trialResultSchema,
            attempts: z.array(
              z.object({
                number: z.number(),
                ending: trialResultSchema.nullable(),
                reason: z.string().nullable(),
              }),
            ),
          }),
        ),
      }),
    ),
  }),
);
export type TaskResults = z.infer<typeof taskResultsSchema>;

/** Both forms already carry every interval. Keep the grading service's missing reasons intact. */
export function costAndLatency(results: ResultsWorkedOut, form: 'countedAsFailures' | 'leftOut') {
  return results[form].configs.map(({ config, pass_rate, figures }) => ({
    configVersionId: config,
    passRate: pass_rate,
    ...figures,
  }));
}

const traceTotals = z.record(
  z.guid(),
  z.object({
    trials: z.int(),
    passed: z.int(),
    calls: z.int(),
    priced: z.int(),
    usd: z.number(),
  }),
);
export const spendReportSchema = z.object({
  traceEstimates: z.object({ countedAsFailures: traceTotals, leftOut: traceTotals }).optional(),
  estimate: estimateSchema.nullable(),
  failureSuggestions: z.object({ actualUsd: z.number().nullable() }),
  agentCostOnly: z.boolean(),
  judge: z.object({
    estimatedUsd: z.number().nullable().optional(),
    actualUsd: z.number().nullable(),
  }),
  agents: z.object({ estimatedUsd: z.number().nullable(), actualUsd: z.number().nullable() }),
  retries: z.object({ estimated: z.literal('Not estimated'), actualUsd: z.number().nullable() }),
  none: z.array(z.string()),
  total: z.object({ actualUsd: z.number().nullable(), incomplete: z.boolean() }),
});
export type SpendReport = z.infer<typeof spendReportSchema>;
