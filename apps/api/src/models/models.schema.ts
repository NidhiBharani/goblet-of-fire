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
  cachedInputPricePerMillion: price.optional(),
  priceUnpricedPins: z.boolean().optional(),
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
const seconds = z.number().positive().max(2_000_000);
export const proxyLimits = z.strictObject({
  timeoutSeconds: seconds,
  concurrency: z.int().positive(),
  retries: z.int().nonnegative(),
  retryWaitSeconds: seconds.max(30),
  rateLimitWaitSeconds: seconds,
});
export const proxyChange = z.strictObject({
  limits: proxyLimits.partial().optional(),
  address: proxyAddress,
  key: z
    .string()
    .regex(/^[\x21-\x7e]+$/)
    .optional(),
  confirmed: z.boolean().optional(),
});
export const proxyAnswer = z.object({
  defaults: proxyLimits,
  limits: proxyLimits.partial(),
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

import { settingSchema } from '../capabilities/capabilities.schema.js';
export const capabilityEstimateSchema = z.object({
  calls: z.number(),
  costUsd: z.number().nullable(),
});
export type CapabilityEstimate = z.infer<typeof capabilityEstimateSchema>;
export const testModelSchema = z.strictObject({ projectId: z.guid() });
export type TestModel = z.infer<typeof testModelSchema>;
export const approveCapabilitiesSchema = z.strictObject({
  settings: z.array(z.string().min(1)).min(1),
});
export type ApproveCapabilities = z.infer<typeof approveCapabilitiesSchema>;
export const capabilityResultSchema = z.object({
  setting: z.string(),
  value: z.union([z.string(), z.boolean(), z.number()]),
  outcome: z.enum(['as_entry', 'differs', 'untested']),
  observed: z.string(),
  correction: settingSchema.nullable(),
});
export type CapabilityResult = z.infer<typeof capabilityResultSchema>;
export const capabilityTestSchema = z.object({
  id: z.guid(),
  projectId: z.guid(),
  versionId: z.guid(),
  testedAt: z.iso.datetime(),
  testedById: z.guid(),
  results: z.array(capabilityResultSchema),
});
export type CapabilityTest = z.infer<typeof capabilityTestSchema>;
export const capabilityTestsSchema = z.array(capabilityTestSchema);
