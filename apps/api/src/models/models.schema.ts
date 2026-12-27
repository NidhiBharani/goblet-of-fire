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

export const proxyAddress = z
  .url({ protocol: /^https?$/ })
  .refine((text) => {
    const url = new URL(text);
    return !url.password && !url.username && !url.search && !url.hash;
  }, 'Use the proxy address without credentials or a query.')
  .transform((url) => url.replace(/\/+$/, ''));
export const proxyChange = z.strictObject({
  address: proxyAddress,
  key: z
    .string()
    .regex(/^[\x21-\x7e]+$/)
    .optional(),
  confirmed: z.boolean().optional(),
});
export const proxyAnswer = z.object({
  address: z.string().nullable(),
  keySet: z.boolean(),
  source: z.enum(['env', 'saved']),
  savedAt: z.string().nullable(),
});
export type ProxyAnswer = z.infer<typeof proxyAnswer>;
export const testResult = z.enum(['ok', 'wrong_address', 'key_refused', 'no_models']);
export const proxyTestAnswer = z.object({
  result: testResult,
  message: z.string(),
  modelCount: z.number(),
});
export type ProxyTestAnswer = z.infer<typeof proxyTestAnswer>;

export const jobSchema = z.enum(['judge', 'ai_reviewer', 'default_model']);
export type ModelJob = z.infer<typeof jobSchema>;
/** A choice of judge is a version in the trail, so it needs a reason. */
export const assignSchema = z.strictObject({
  modelEntryId: z.guid(),
  reason: reason.optional(),
});
export const assignmentSchema = z.object({
  job: jobSchema,
  modelEntryId: z.string(),
  name: z.string(),
  state: modelSchema.shape.state,
  family: z.string().nullable(),
  savedById: z.string(),
  createdAt: z.string(),
});
export const assignmentsSchema = z.record(jobSchema, assignmentSchema.nullable());
export type Assignments = z.infer<typeof assignmentsSchema>;

export const webDraftSchema = z.strictObject({
  projectId: z.guid(),
  pages: z
    .array(z.url({ protocol: /^https$/ }))
    .min(1)
    .max(5),
});
export const draftAnswerSchema = z.union([
  modelVersionSchema,
  z.object({ template: modelContentSchema }),
]);
export type DraftAnswer = z.infer<typeof draftAnswerSchema>;

export const newModelSchema = z.strictObject({
  name: typedText.pipe(z.string().min(1).max(500)),
  reason,
});
export const modelDetailSchema = modelSchema.extend({
  configs: z.array(z.object({ id: z.string(), name: z.string(), projectId: z.string() })),
  runs: z.array(
    z.object({
      id: z.string(),
      number: z.number(),
      projectId: z.string(),
      experimentId: z.string(),
    }),
  ),
  requiresRescore: z.boolean(),
});
export type ModelDetail = z.infer<typeof modelDetailSchema>;
