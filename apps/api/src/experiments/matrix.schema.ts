import { z } from 'zod';
import {
  configPairSchema,
  harnessSettingsSchema,
  resolvedConfigSchema,
} from '../configs/config.schema.js';
import { estimateSchema } from './estimate.js';

// Keep even an out-of-range number in the matrix. Validate its effect on each cell separately.
const overrides = harnessSettingsSchema.extend({
  temperature: z.number().nullable(),
  thinkingEffort: z.string().nullable(),
  maxOutputTokens: z.number().nullable(),
  timeoutSeconds: z.number().nullable(),
  stepBudget: z.number(),
  tokenBudget: z.number(),
});
const fields = overrides.shape;
const settings = z
  .strictObject({
    temperature: fields.temperature.array().min(1),
    thinkingEffort: fields.thinkingEffort.array().min(1),
    maxOutputTokens: fields.maxOutputTokens.array().min(1),
    timeoutSeconds: fields.timeoutSeconds.array().min(1),
    stepBudget: fields.stepBudget.array().min(1),
    tokenBudget: fields.tokenBudget.array().min(1),
    instructions: fields.instructions.array().min(1),
    skills: fields.skills.array().min(1),
    skillVersionIds: fields.skillVersionIds.array().min(1),
    memoryMode: fields.memoryMode.array().min(1),
    seedMemoryVersionId: fields.seedMemoryVersionId.array().min(1),
    tools: fields.tools.array().min(1),
  })
  .partial();
export const matrixDimensionSchema = z.enum([
  'modelConfigVersionId',
  'harnessConfigVersionId',
  ...settings.keyof().options,
]);
export type MatrixDimension = z.infer<typeof matrixDimensionSchema>;

const key = z.string().min(1);
const id = z.guid().toLowerCase();
export const matrixRequestSchema = z.strictObject({
  modelConfigVersionIds: id.array().min(1),
  harnessConfigVersionIds: id.array().min(1),
  settings: settings.optional(),
  /** Omit to select all compatible cells. Keys come from the preview. */
  selected: key.array().optional(),
  baseline: key.optional(),
  /** Compare along each named dimension while holding all others fixed. */
  compareBy: matrixDimensionSchema.array().optional(),
  pairs: z.strictObject({ reference: key, compared: key }).array().optional(),
});
export type MatrixRequest = z.infer<typeof matrixRequestSchema>;

export const matrixCellSchema = z.strictObject({
  key,
  selection: configPairSchema.extend({ overrides: overrides.partial() }),
  selected: z.boolean(),
  /** Null for a compatible combination, even when left out by the runner. */
  reason: z.string().nullable(),
  resolved: resolvedConfigSchema.nullable(),
  /** Key of the selected cell that supplies this run, if shared. */
  equivalentTo: key.nullable(),
  /** A preview uses the canonical cell key. Applied plans use snapshot version IDs. */
  configVersionId: z.string().nullable(),
});
export type MatrixCell = z.infer<typeof matrixCellSchema>;

export const matrixSchema = z.strictObject({
  request: matrixRequestSchema,
  dimensions: matrixDimensionSchema.array(),
  cells: matrixCellSchema.array(),
  baseline: key.nullable(),
});
export type Matrix = z.infer<typeof matrixSchema>;

export const matrixAnswerSchema = z.object({
  matrix: matrixSchema,
  runs: z.int(),
  trials: z.int(),
  plannedComparisons: z.int(),
  estimate: estimateSchema,
});
export type MatrixAnswer = z.infer<typeof matrixAnswerSchema>;
