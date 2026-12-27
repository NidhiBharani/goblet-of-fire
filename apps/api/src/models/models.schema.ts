import { z } from 'zod';
import { familySchema, reason, versionFields } from '../capabilities/capabilities.schema.js';
import { typedText } from '../typed-text.js';

export const limit = z.int().positive().max(2147483647).nullable();
const price = z.number().nonnegative().nullable();
export const modelContentSchema = z.strictObject({
  family: typedText.pipe(z.string().min(1)).nullable(),
  realModel: typedText.pipe(z.string().min(1)).nullable(),
  contextWindow: limit,
  maxOutputTokens: limit,
  inputPricePerMillion: price,
  outputPricePerMillion: price,
  priceDate: z.iso.date().nullable(),
  capabilities: familySchema,
  origin: z.enum(['prebuilt', 'template', 'web_lookup', 'proxy', 'manual']),
});
export type ModelContent = z.infer<typeof modelContentSchema>;
export const modelVersionSchema = z.object({
  ...versionFields,
  modelEntryId: z.string(),
  content: modelContentSchema,
});
export type ModelVersion = z.infer<typeof modelVersionSchema>;
export const modelSchema = z.object({
  id: z.string(),
  name: z.string(),
  state: z.enum(['discovered', 'draft', 'approved', 'disabled', 'retired']),
  family: z.string().nullable(),
  match: z.enum(['matched', 'needs_registration', 'retired']),
  currentVersion: modelVersionSchema,
  warning: z.string().nullable(),
  lastSeenAt: z.string().nullable(),
  lastSyncedAt: z.string().nullable(),
});
export type ModelAnswer = z.infer<typeof modelSchema>;
export const editModelSchema = z.strictObject({
  baseVersionId: z.guid(),
  reason,
  content: modelContentSchema.extend({ capabilities: z.json() }),
});
export const restoreSchema = z.strictObject({
  versionId: z.guid(),
  baseVersionId: z.guid().optional(),
  reason,
});
