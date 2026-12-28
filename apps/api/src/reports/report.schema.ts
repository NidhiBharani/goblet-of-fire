import { experimentSchema } from '../experiments/experiment.schema.js';
import { typedText } from '../typed-text.js';
import { z } from 'zod';
import { configVersionSchema } from '../configs/config.schema.js';
import { planSchema } from '../experiments/plan.js';
import { resultsSchema, spendReportSchema } from '../experiments/results.schema.js';
import { trialResultSchema, trialSchema } from '../trials/trial.schema.js';
import {
  isComparisonResult,
  type ComparisonResult,
  isRunMeasures,
  type RunMeasures,
} from '@goblet/contracts';

export const reportText = z.strictObject({
  recommendation: typedText,
  conclusion: typedText,
  notes: typedText,
  chosenTrialIds: z
    .array(z.guid().toLowerCase())
    .max(3)
    .refine((ids) => new Set(ids).size === ids.length),
});
export type ReportText = z.infer<typeof reportText>;
const code = z.enum([
  'few_tasks',
  'tasks_not_reviewed',
  'trials_not_scored',
  'earlier_attempts',
  'tasks_used_before',
  'judge_family_under_test',
  'looser_analysis',
  'several_changes',
  'outside_access',
  'revised_results',
]);
const limitation = z.object({ code, words: z.string(), limits: z.boolean(), count: z.number() });
export type Limitation = z.infer<typeof limitation>;
const byAgent = z.array(
  z.object({ configVersionId: z.string(), agents: z.array(z.custom<RunMeasures>(isRunMeasures)) }),
);
export const snapshotSchema = reportText.extend({
  experimentId: z.string(),
  name: z.string(),
  hypothesis: z.string(),
  setup: planSchema,
  configs: z.array(configVersionSchema),
  taskVersions: z
    .array(
      trialSchema.shape.task.extend({
        configs: z.array(
          z.object({ configVersionId: z.string(), profile: trialSchema.shape.profile.unwrap() }),
        ),
      }),
    )
    .optional(),
  agents: z.array(z.object({ id: z.string(), name: z.string() })),
  n: z.object({ mainTasks: z.number(), tasks: z.number(), trials: z.number() }),
  results: resultsSchema,
  spend: spendReportSchema.nullable(),
  chosenTrials: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      taskVersionId: z.string(),
      configVersionId: z.string(),
      scoreVersion: z.number().optional(),
      index: z.number(),
      result: trialResultSchema.nullable(),
    }),
  ),
  overrides: z.array(
    z.object({ setting: z.string(), name: z.string(), value: z.string(), default: z.string() }),
  ),
  limitations: z.array(limitation),
  earlierExperiments: experimentSchema.shape.earlierExperiments.default([]),
  byAgent: z.object({ countedAsFailures: byAgent, leftOut: byAgent }),
});
export type ReportSnapshot = z.infer<typeof snapshotSchema>;
export const decisionInput = z.strictObject({
  decision: z.enum(['keep', 'drop', 'more_evidence']),
  reason: typedText.min(1),
});
export const decisionsSchema = z.array(
  decisionInput.extend({
    number: z.number(),
    accountId: z.guid(),
    name: z.string(),
    at: z.iso.datetime(),
  }),
);
export type Decisions = z.infer<typeof decisionsSchema>;
export const reportAnswer = snapshotSchema.extend({
  demo: z.boolean().optional(),
  demoSource: z.string().optional(),
  number: z.number().nullable(),
  publishedAt: z.string().nullable(),
  publishedBy: z.string().nullable(),
  state: z.enum(['draft', 'published']),
  decisions: decisionsSchema,
  latestVersion: z.number().optional(),
  comparison: z.custom<ComparisonResult>(isComparisonResult).nullable(),
  resultsByAgent: snapshotSchema.shape.byAgent.shape.leftOut,
  findings: z.array(
    z.object({
      reference: z.string(),
      config: z.string(),
      verdict: z.enum(['better', 'worse', 'same', 'inconclusive', 'no_verdict']),
      words: z.string(),
    }),
  ),
});
export type Report = z.infer<typeof reportAnswer>;
