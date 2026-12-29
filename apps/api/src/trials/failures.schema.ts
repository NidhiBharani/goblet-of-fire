import { z } from 'zod';
import { typedText } from '../typed-text.js';
export const categorySchema = z.enum([
  'harness_crash',
  'loop',
  'limit_reached',
  'invalid_tool_arguments',
  'stopped_early',
  'graders_disagree',
  'wrong_tool',
  'unknown',
]);
export type Category = z.infer<typeof categorySchema>;
const note = typedText.min(1).max(5000);
export const labelInput = z.strictObject({ category: categorySchema, note: note.optional() });
export const diagnosisInput = z.strictObject({
  cause: z.enum(['model', 'harness', 'config', 'task', 'platform']),
  note,
  crossCheckId: z.guid().optional(),
});
export const diagnosisSchema = diagnosisInput.extend({
  source: z.enum(['human', 'oracle']).default('human'),
  suggestionId: z.string().nullish(),
  id: z.string(),
  number: z.number(),
  crossCheckId: z.string().nullable(),
  byId: z.string(),
  at: z.string(),
  taskVersionId: z.string(),
  afterCompletion: z.boolean(),
  trialId: z.string(),
});
export const oraclePagination = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(2147483647).default(0),
});
export const evidenceSchema = z.array(
  z.object({ position: z.number().int().positive(), quote: z.string().trim().min(1) }),
);
export const labelSchema = z.object({
  category: categorySchema,
  source: z.enum(['rule', 'person', 'suggestion']),
  evidence: evidenceSchema,
  note: z.string().nullable(),
  byId: z.string().nullable(),
  at: z.string(),
});
export const leftOutSchema = z.array(
  z.object({
    what: z.enum(['changed_files', 'tool_output']),
    setting: z.enum(['traceDetail', 'retainedFiles']),
    value: z.string(),
  }),
);
export const trialScoringSchema = z.object({
  scoring: z.enum(['recorded', 'current']).optional(),
  scoreVersion: z.coerce.number().int().positive().max(2147483647).optional(),
});
export type TrialScoring = z.infer<typeof trialScoringSchema>;
export const filtersSchema = trialScoringSchema.extend({
  config: z.guid().optional(),
  task: z.guid().optional(),
  agent: z.guid().optional(),
  main: z.stringbool().optional(),
  'counts-as': z.enum(['passed', 'failed', 'not-scored', 'scored']).optional(),
  category: categorySchema.optional(),
  'awaiting-diagnosis': z
    .enum(['counted-as-failures', 'left-out', 'only', 'true', 'false'])
    .optional(),
  grader: z.string().optional(),
  measure: z.string().optional(),
});
export type TrialFilters = z.infer<typeof filtersSchema>;
export const failuresSchema = z.object({
  state: z.string(),
  configs: z.array(
    z.object({ configVersionId: z.string(), name: z.string(), baseline: z.boolean() }),
  ),
  rows: z.array(
    z.object({
      category: categorySchema,
      counts: z.array(
        z.object({ configVersionId: z.string(), failed: z.number(), change: z.number() }),
      ),
    }),
  ),
  toClassify: z.array(z.string()),
});
export type Failures = z.infer<typeof failuresSchema>;

export const suggestionSchema = z.object({
  id: z.string(),
  cause: diagnosisInput.shape.cause,
  fix: z.string(),
  basedOn: z
    .array(z.object({ trialId: z.guid(), note: z.string(), by: z.string(), at: z.string() }))
    .min(1),
  state: z.enum(['offered', 'accepted', 'rejected']),
});
export const suggestionsSchema = z.array(suggestionSchema);
export type Suggestion = z.infer<typeof suggestionSchema>;
export const acceptSuggestion = z.strictObject({ note });
export const rejectSuggestion = z.strictObject({ reason: note });
