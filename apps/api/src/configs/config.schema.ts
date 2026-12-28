import { z } from 'zod';
import { typedText } from '../typed-text.js';

/** What each setting is called, on the page and in a refusal. */
export const settingNames = {
  temperature: 'Temperature',
  thinkingEffort: 'Thinking effort',
  maxOutputTokens: 'Max output tokens',
  stepBudget: 'Step budget',
  tokenBudget: 'Token budget',
  memoryMode: 'Memory',
  skills: 'Skills',
  tools: 'Tools',
  profiles: 'Agent profile',
} as const;

const countOf = (setting: keyof typeof settingNames) =>
  z
    .int(`${settingNames[setting]} must be a whole number`)
    .positive(`${settingNames[setting]} must be above zero`);

const id = z.guid().toLowerCase();
export const profilesSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('none') }),
  // Older versions retain their original mappings for evidence and comparisons.
  z.strictObject({
    mode: z.literal('each_agents_own'),
    versions: z.array(z.strictObject({ agentId: id, profileVersionId: id })).default([]),
  }),
  z.strictObject({ mode: z.literal('named'), profileVersionId: id }),
]);

/** What a config version sets, besides its harness and its model. Null is the model's own default. */
export const configSettingsSchema = z.strictObject({
  temperature: z
    .number('Temperature must be a number')
    .nonnegative('Temperature must be zero or more')
    .nullable(),
  thinkingEffort: z.string().min(1).nullable(),
  maxOutputTokens: countOf('maxOutputTokens').nullable(),
  /** The most model calls one trial may make. */
  stepBudget: countOf('stepBudget'),
  /** The most tokens one trial may use. */
  tokenBudget: countOf('tokenBudget'),
  // Reading a version from before these settings never changes its content hash.
  memoryMode: z.enum(['on', 'on_from_seed', 'shared', 'off']).default('off'),
  skills: z.enum(['own_and_profile', 'profile_only', 'off']).default('own_and_profile'),
  tools: z
    .array(z.enum(['files', 'terminal', 'web_search', 'code_execution']))
    .nullable()
    .default(null),
  profiles: profilesSchema.default({ mode: 'none' }),
});
export type ConfigSettings = z.infer<typeof configSettingsSchema>;

/**
 * Every level a model family has (docs/prd/model-families.md), lowest first. Which of them one
 * model takes is for the capability map to say.
 */
export const thinkingEfforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

export const configSummarySchema = z.object({
  ownerId: z.guid().optional(),
  archivedAt: z.iso.datetime().optional(),
  configId: z.string(),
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
  warning: z.string().nullable(),
  startedFromId: id.nullable(),
  savedById: id.nullable(),
  createdAt: z.iso.datetime(),
  contentHash: z.string(),
  harnessBuildId: z.string(),
  modelEntryId: z.string(),
  settings: configSettingsSchema,
});
export type ConfigVersionAnswer = z.infer<typeof configVersionSchema>;

/** What `GET /api/projects/:projectId/config-versions` answers: every version, newest first. */
export const configVersionListSchema = z.array(configVersionSchema);

/** A change to a config, as all that its next version will hold. */
export const configChangeSchema = z.strictObject({
  /** The version it starts from, which stays as it is. */
  configVersionId: id,
  harnessBuildId: id,
  modelEntryId: id,
  // Omitting this field on edit would silently clear a pinned profile or an old mapping.
  settings: configSettingsSchema.extend({ profiles: profilesSchema }),
  reason: typedText.pipe(
    z
      .string()
      .min(1, 'Give a reason for each config change')
      .max(500)
      .regex(/^[^\r\n]+$/),
  ),
});
export type ConfigChange = z.infer<typeof configChangeSchema>;

/** What `GET /api/harness-builds` answers: every installed build, by name and then the oldest release first. */
export const harnessBuildListSchema = z.array(
  z.object({ id: z.string(), name: z.string(), version: z.string() }),
);
export type HarnessBuildSummary = z.infer<typeof harnessBuildListSchema>[number];

/** What `GET /api/model-entries` answers, by name. */
export const modelEntryListSchema = z.array(
  z.object({ id: z.string(), name: z.string(), state: z.string().optional() }),
);
export type ModelEntrySummary = z.infer<typeof modelEntryListSchema>[number];

export const newConfigSchema = configChangeSchema.omit({ configVersionId: true }).extend({
  name: typedText.pipe(z.string().min(1)),
  settings: configChangeSchema.shape.settings
    .extend({
      profiles: configSettingsSchema.shape.profiles,
      temperature: configSettingsSchema.shape.temperature.default(null),
      memoryMode: configSettingsSchema.shape.memoryMode.unwrap().optional(),
      thinkingEffort: configChangeSchema.shape.settings.shape.thinkingEffort.default(null),
      maxOutputTokens: configSettingsSchema.shape.maxOutputTokens.default(null),
      stepBudget: countOf('stepBudget').default(30),
      tokenBudget: countOf('tokenBudget').default(200_000),
    })
    .prefault({}),
});
export type NewConfig = z.infer<typeof newConfigSchema>;

const differenceValue = z.union([
  z.string(),
  z.number(),
  configSettingsSchema.shape.tools.unwrap(),
  profilesSchema,
]);
export const coverageSchema = z.object({
  awaitingDiagnosis: z.number(),
  profiles: z.array(
    z.object({
      id: z.string(),
      profileId: z.string(),
      name: z.string(),
      number: z.number(),
      seeded: z.boolean(),
      // Older recorded demo pages predate harness scope.
      harnessName: z.string().nullable().default(null),
      incompatibleBuilds: z.record(z.string(), z.string()).default({}),
    }),
  ),
  versions: z.array(
    configVersionSchema.extend({
      differences: z.array(
        z.object({
          part: z.string(),
          name: z.string(),
          from: differenceValue,
          to: differenceValue,
        }),
      ),
      scoreVersion: z.number().nullable(),
      author: z.string().nullable(),
      modelState: z.string(),
      tested: z.boolean().nullable(),
      verdict: z.enum(['better', 'worse', 'inconclusive', 'same', 'no_verdict']).nullable(),
      experiment: z.string().nullable(),
    }),
  ),
});
export type CoverageVersion = z.infer<typeof coverageSchema>['versions'][number];
