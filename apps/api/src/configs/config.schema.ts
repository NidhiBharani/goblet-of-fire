import { z } from 'zod';
import { typedText } from '../typed-text.js';

/** What each setting is called, on the page and in a refusal. */
export const settingNames = {
  temperature: 'Temperature',
  thinkingEffort: 'Thinking effort',
  maxOutputTokens: 'Max output tokens',
  timeoutSeconds: 'Proxy timeout (seconds)',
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
  /** Maximum silence per request. Omitted or null inherits the proxy link. */
  timeoutSeconds: countOf('timeoutSeconds').max(2_000_000).nullish(),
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

/** Settings are independent of the other component. Null delegates to the model or harness. */
const fields = configSettingsSchema.shape;
export const modelSettingsSchema = configSettingsSchema.pick({
  temperature: true,
  thinkingEffort: true,
  maxOutputTokens: true,
  timeoutSeconds: true,
});
export type ModelSettings = z.infer<typeof modelSettingsSchema>;
export const harnessSettingsSchema = z.strictObject({
  stepBudget: fields.stepBudget,
  tokenBudget: fields.tokenBudget,
  memoryMode: fields.memoryMode.unwrap(),
  tools: fields.tools.unwrap(),
  skills: fields.skills.unwrap(),
  instructions: typedText,
  skillVersionIds: id.array(),
  seedMemoryVersionId: id.nullable(),
});
export type HarnessSettings = z.infer<typeof harnessSettingsSchema>;

/** Equivalences declared by the adapter for a particular release. */
export const normalizationSchema = z.strictObject({
  toolsAsSet: z.boolean().optional(),
  defaultTools: fields.tools.unwrap().unwrap().optional(),
  emptyProfileDisablesSkills: z.boolean().optional(),
});

// Keep requested values in the library and matrix. Use the same execution settings
// for run identity, deployment evidence and finding an evaluated pair in the library.
export function effectiveHarnessSettings(
  requested: HarnessSettings,
  rules?: z.infer<typeof normalizationSchema>,
): HarnessSettings {
  const settings = { ...requested };
  if (settings.tools && rules?.toolsAsSet) settings.tools = [...new Set(settings.tools)].sort();
  if (settings.tools && rules?.defaultTools) {
    const defaults = rules.toolsAsSet
      ? [...new Set(rules.defaultTools)].sort()
      : rules.defaultTools;
    if (
      settings.tools.length === defaults.length &&
      settings.tools.every((v, i) => v === defaults[i])
    )
      settings.tools = null;
  }
  if (
    rules?.emptyProfileDisablesSkills &&
    settings.skills === 'profile_only' &&
    !settings.skillVersionIds.length
  )
    settings.skills = 'off';
  if (settings.skills === 'off') settings.skillVersionIds = [];
  if (!['on_from_seed', 'shared'].includes(settings.memoryMode))
    settings.seedMemoryVersionId = null;
  return settings;
}

export const configOverridesSchema = modelSettingsSchema
  .extend(harnessSettingsSchema.shape)
  .partial();
export type ConfigOverrides = z.infer<typeof configOverridesSchema>;
export const configPairSchema = z.strictObject({
  modelConfigVersionId: id,
  harnessConfigVersionId: id,
});
export type ConfigPair = z.infer<typeof configPairSchema>;
export const configSelectionSchema = configPairSchema.extend({
  overrides: configOverridesSchema.optional(),
});
export type ConfigSelection = z.infer<typeof configSelectionSchema>;

const versionInfo = z.object({
  configId: id,
  versionId: id,
  ownerId: id,
  name: z.string(),
  archivedAt: z.iso.datetime().nullable(),
  disabled: z.boolean().optional(),
  number: z.int(),
  note: z.string(),
  savedById: id,
  savedByName: z.string().optional(),
  startedFromId: id.nullable(),
  createdAt: z.iso.datetime(),
  contentHash: z.string(),
  warning: z.string().nullable(),
});
const buildLabel = z.object({ name: z.string(), version: z.string() });
export const modelConfigVersionSchema = versionInfo.extend({
  modelEntryId: id,
  modelEntryVersionId: id,
  model: z.string(),
  modelEntryNumber: z.int(),
  realModel: z.string().nullable(),
  settings: modelSettingsSchema,
});
export type ModelConfigVersion = z.infer<typeof modelConfigVersionSchema>;
export const harnessConfigVersionSchema = versionInfo.extend({
  harnessBuildId: id,
  harness: buildLabel,
  normalization: normalizationSchema.optional(),
  settings: harnessSettingsSchema,
});
export type HarnessConfigVersion = z.infer<typeof harnessConfigVersionSchema>;
export const modelConfigDetailSchema = modelConfigVersionSchema.extend({
  versions: modelConfigVersionSchema.array(),
});
export const harnessConfigDetailSchema = harnessConfigVersionSchema.extend({
  versions: harnessConfigVersionSchema.array(),
});

export const resolvedConfigSchema = configPairSchema.extend({
  modelEntryId: id,
  modelEntryVersionId: id,
  harnessBuildId: id,
  name: z.string(),
  model: z.string(),
  harness: buildLabel,
  settings: configSettingsSchema,
  modelSettings: modelSettingsSchema,
  harnessSettings: harnessSettingsSchema,
  contentHash: z.string(),
  modelWarning: z.string().optional(),
  warnings: z.string().array(),
  versions: z.object({ adapterEntryId: id, modelEntryVersionId: id, pairEntryId: id.nullable() }),
  image: z.string(),
});

export type ResolvedConfig = z.infer<typeof resolvedConfigSchema>;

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
  modelConfigVersionId: id.nullish(),
  harnessConfigVersionId: id.nullish(),
  modelEntryVersionId: id.nullish(),
  modelEntryNumber: z.int().optional(),
  harnessSettings: harnessSettingsSchema.nullish(),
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
  id.array(),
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

const component = z.strictObject({
  name: newConfigSchema.shape.name,
  reason: configChangeSchema.shape.reason,
});
export const newModelConfigSchema = component.extend({
  modelEntryVersionId: id,
  settings: modelSettingsSchema.partial().optional(),
});
export const newHarnessConfigSchema = component.extend({
  harnessBuildId: id,
  settings: harnessSettingsSchema.partial().optional(),
});
export const modelConfigChangeSchema = newModelConfigSchema.omit({ name: true }).extend({
  baseVersionId: id,
  basedOnVersionId: id.optional(),
  settings: modelSettingsSchema,
});
export const harnessConfigChangeSchema = newHarnessConfigSchema.omit({ name: true }).extend({
  baseVersionId: id,
  basedOnVersionId: id.optional(),
  settings: harnessSettingsSchema,
});
export type NewModelConfig = z.infer<typeof newModelConfigSchema>;
export type NewHarnessConfig = z.infer<typeof newHarnessConfigSchema>;
export type ModelConfigChange = z.infer<typeof modelConfigChangeSchema>;
export type HarnessConfigChange = z.infer<typeof harnessConfigChangeSchema>;
