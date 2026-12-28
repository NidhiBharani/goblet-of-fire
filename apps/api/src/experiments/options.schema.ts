import { z } from 'zod';
import { configSettingsSchema } from '../configs/config.schema.js';
import { matrixRequestSchema } from './matrix.schema.js';
import { estimateSchema } from './estimate.js';

const id = z.guid().toLowerCase();
export const gridSchema = z.strictObject({
  baselineId: id,
  harnessBuildIds: z.array(id).min(1),
  modelEntryIds: z.array(id).min(1),
  settings: z.partialRecord(configSettingsSchema.keyof(), z.array(z.json()).min(1)),
});
export type Grid = z.infer<typeof gridSchema>;
export const compositionSchema = z.object({
  harnessBuildId: id,
  modelEntryId: id,
  settings: configSettingsSchema,
});
export type Composition = z.infer<typeof compositionSchema>;
export const gridAnswerSchema = z.object({
  configs: z.array(z.object({ composition: compositionSchema, configVersionId: id.nullable() })),
  leftOut: z.array(
    z.object({
      composition: compositionSchema.extend({ settings: z.record(z.string(), z.unknown()) }),
      reason: z.string(),
    }),
  ),
  trials: z.number(),
  estimate: estimateSchema,
});
export type GridAnswer = z.infer<typeof gridAnswerSchema>;

import { experimentStateSchema } from './experiment.schema.js';
import { comparisonPairSchema, spendingCapSchema } from './plan.js';
const completed = { finished: z.number(), total: z.number() };
export const experimentProgressSchema = z.object({
  state: experimentStateSchema,
  counts: z.object({
    ...completed,
    running: z.number(),
    waiting: z.number(),
    notScored: z.number(),
    cancelled: z.number(),
  }),
  runs: z.array(z.object({ ...completed, configVersionId: id, label: z.string() })),
  spendUsd: z.number().nullable(),
  spendTokens: z.number().nullable(),
  cap: spendingCapSchema.nullable(),
  remainingMs: z.number().nullable(),
});
export type ExperimentProgress = z.infer<typeof experimentProgressSchema>;

export const setBudgetSchema = z.strictObject({ amountUsd: z.number().nonnegative().nullable() });
export type SetBudget = z.infer<typeof setBudgetSchema>;
const spend = { spentUsd: z.number(), unknownPriceCalls: z.number() };
export const projectBudgetSchema = z.object({
  month: z.string(),
  amountUsd: z.number().nullable(),
  ...spend,
  leftUsd: z.number().nullable(),
  alertAtUsd: z.number().nullable(),
  byPurpose: z.array(z.object({ purpose: z.string(), ...spend })),
});
export type Budget = z.infer<typeof projectBudgetSchema>;

export const followUpSchema = z.strictObject({
  gapPoints: z.number().positive().max(100),
  comparison: comparisonPairSchema.optional(),
});
export type FollowUp = z.infer<typeof followUpSchema>;
export const followUpAnswerSchema = z.object({
  id,
  missingTasks: z.number(),
  atLeast: z.boolean(),
  trialsPerMainTask: z.number(),
});
export type FollowUpAnswer = z.infer<typeof followUpAnswerSchema>;
import { typedText } from '../typed-text.js';
import { planSchema } from './plan.js';
export const newSetupSchema = z.strictObject({
  name: typedText.pipe(z.string().min(1).max(120)),
  experimentId: id,
  includeMatrix: z.boolean().optional(),
});
export type NewSetup = z.infer<typeof newSetupSchema>;
export const storedSetupSchema = z.object({
  id,
  name: z.string(),
  ownerId: id,
  plan: planSchema
    .omit({ hypothesis: true, matrix: true })
    .extend({ matrixRequest: matrixRequestSchema.optional() }),
});
export const setupSchema = storedSetupSchema.extend({
  plan: storedSetupSchema.shape.plan.omit({ sourceProfiles: true }).strip(),
});
export type Setup = z.infer<typeof setupSchema>;
export const setupsSchema = z.array(setupSchema);
import { reviewModeSchema } from '../tasks/task.schema.js';
export const projectPlanSchema = z.strictObject({
  harnessBuildId: id.nullable(),
  modelEntryId: id.nullable(),
  settings: configSettingsSchema,
  trialsPerTask: planSchema.shape.trialsPerTask,
  execution: planSchema.shape.execution,
  analysis: planSchema.shape.analysis,
});
export type ProjectPlan = z.infer<typeof projectPlanSchema>;
export const setDefaultsSchema = projectPlanSchema.extend({ reviewMode: reviewModeSchema });
export type SetDefaults = z.infer<typeof setDefaultsSchema>;
export const defaultsSchema = setDefaultsSchema.extend({
  problems: z.array(z.object({ field: z.string(), reason: z.string() })),
});
export type ProjectDefaults = z.infer<typeof defaultsSchema>;
