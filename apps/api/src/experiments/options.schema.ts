import { z } from 'zod';
import { configSettingsSchema } from '../configs/config.schema.js';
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
