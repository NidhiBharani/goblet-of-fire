import { z } from 'zod';
import { configVersionSchema } from '../configs/config.schema.js';
import { configParts } from '../configs/config-difference.js';
import { estimateSchema } from '../experiments/estimate.js';
import { trialResultSchema, trialStateSchema, trialSchema } from './trial.schema.js';

export const CROSS_CHECK_TRIALS = { minimum: 1, maximum: 10, default: 3 };
export const selectionSchema = z.strictObject({
  configVersionIds: z
    .array(z.guid().toLowerCase())
    .min(1)
    .refine((ids) => new Set(ids).size === ids.length),
  trialsPerConfig: z
    .number()
    .int()
    .min(CROSS_CHECK_TRIALS.minimum)
    .max(CROSS_CHECK_TRIALS.maximum)
    .default(CROSS_CHECK_TRIALS.default),
});
export type Selection = z.infer<typeof selectionSchema>;
export const startCrossCheckSchema = selectionSchema.extend({
  hypothesis: z.string().trim().min(1).max(5000),
});
export const crossCheckEstimateSchema = estimateSchema.extend({
  judgeCostUsd: z.number().nullable(),
  formula: z.string(),
});
export type CrossCheckEstimate = z.infer<typeof crossCheckEstimateSchema>;
const member = z.object({
  trialId: z.string(),
  profile: trialSchema.shape.profile,
  state: trialStateSchema,
  result: trialResultSchema.nullable(),
});
export const crossCheckSchema = z.object({
  id: z.string(),
  hypothesis: z.string(),
  startedBy: z.object({ id: z.string(), name: z.string() }),
  spendUsd: z.number().nullable(),
  task: trialSchema.shape.task,
  original: member.extend({ config: configVersionSchema }),
  rows: z.array(
    z.object({
      config: configVersionSchema,
      differsIn: z.array(z.enum(configParts)),
      trials: z.array(member),
    }),
  ),
  hint: z.string(),
});
export type CrossCheck = z.infer<typeof crossCheckSchema>;
