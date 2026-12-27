import { z } from 'zod';

/** What a config version sets, besides its harness and its model. Null is the model's own default. */
export const configSettingsSchema = z.strictObject({
  temperature: z.number().nonnegative().nullable(),
  thinkingEffort: z.string().min(1).nullable(),
  maxOutputTokens: z.int().positive().nullable(),
  /** The most model calls one trial may make. */
  stepBudget: z.int().positive(),
  /** The most tokens one trial may use. */
  tokenBudget: z.int().positive(),
});
export type ConfigSettings = z.infer<typeof configSettingsSchema>;

export const settingNames: Record<keyof ConfigSettings, string> = {
  temperature: 'Temperature',
  thinkingEffort: 'Thinking effort',
  maxOutputTokens: 'Max output tokens',
  stepBudget: 'Step budget',
  tokenBudget: 'Token budget',
};

const configSummarySchema = z.object({
  versionId: z.string(),
  name: z.string(),
  number: z.number(),
  harness: z.object({ name: z.string(), version: z.string() }),
  model: z.string(),
});
export type ConfigSummary = z.infer<typeof configSummarySchema>;

/** What `GET /api/projects/:projectId/configs` answers: each config at its newest version. */
export const configListSchema = z.array(configSummarySchema);

/** What `GET /api/projects/:projectId/config-versions/:versionId` answers. */
export const configVersionSchema = configSummarySchema.extend({
  /** Why the version was made. */
  note: z.string(),
  contentHash: z.string(),
  settings: configSettingsSchema,
});
export type ConfigVersionAnswer = z.infer<typeof configVersionSchema>;

/** What `GET /api/projects/:projectId/config-versions` answers: every version, newest first. */
export const configVersionListSchema = z.array(configVersionSchema);
