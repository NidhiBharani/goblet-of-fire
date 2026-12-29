import { refusals, type Options } from '@goblet/api/allowed-options';
import {
  modelConfigDetailSchema,
  harnessConfigDetailSchema,
  modelConfigVersionSchema,
  harnessConfigVersionSchema,
  type ModelConfigVersion,
  type HarnessConfigVersion,
  type HarnessSettings,
  type ModelSettings,
} from '@goblet/api/config';
import { z } from 'zod';
import { harnessBuild, inWords } from '../ui/words';

export type Library = 'model-configs' | 'harness-configs';
export const titles = { 'model-configs': 'Model Configs', 'harness-configs': 'Harness Configs' };
export const singular = { 'model-configs': 'model config', 'harness-configs': 'harness config' };
export type Version = ModelConfigVersion | HarnessConfigVersion;
export const versionSchema = modelConfigVersionSchema.or(harnessConfigVersionSchema);
export const detailSchema = modelConfigDetailSchema.or(harnessConfigDetailSchema);
export function pin(version: Version) {
  return 'model' in version
    ? version.model + ' v' + String(version.modelEntryNumber)
    : harnessBuild(version.harness);
}

export type Errors = Partial<Record<string, string>>;
export function problems(
  schema: z.ZodType,
  settings: ModelSettings | HarnessSettings,
  options: Options,
) {
  const errors: Errors = {};
  for (const { path, message } of schema.safeParse(settings).error?.issues ?? [])
    errors[String(path[0])] ??= message + '.';
  for (const { setting, reason, instead } of refusals(options, settings))
    errors[setting] ??= reason + ' ' + instead;
  return errors;
}

export function modelValues(settings: ModelSettings) {
  return {
    Temperature: settings.temperature?.toString() ?? 'Model default',
    'Thinking effort':
      settings.thinkingEffort === 'none'
        ? 'No thinking'
        : settings.thinkingEffort
          ? inWords(settings.thinkingEffort)
          : 'Model default',
    'Proxy timeout (seconds)': settings.timeoutSeconds?.toLocaleString('en') ?? 'Proxy default',
    'Max output tokens': settings.maxOutputTokens?.toLocaleString('en') ?? 'Model default',
  };
}

export const skillModes = {
  own_and_profile: 'Harness and selected skills',
  profile_only: 'Selected skills only',
  off: 'Off',
};
export const memoryModes = {
  off: 'Off',
  on: 'On',
  on_from_seed: 'On, from seed',
  shared: 'Shared',
};

export function harnessValues(settings: HarnessSettings, resource: (id: string) => string) {
  return {
    'Step budget': settings.stepBudget.toLocaleString('en'),
    'Token budget': settings.tokenBudget.toLocaleString('en'),
    Instructions: settings.instructions || 'None',
    Tools:
      settings.tools === null
        ? 'Harness defaults without web'
        : settings.tools.map(inWords).join(', ') || 'None',
    'Skill mode': skillModes[settings.skills],
    Skills: settings.skillVersionIds.map(resource).join(', ') || 'None',
    Memory: memoryModes[settings.memoryMode],
    'Seed memory': settings.seedMemoryVersionId ? resource(settings.seedMemoryVersionId) : 'None',
  };
}

export const draftsSchema = z.array(
  z.object({
    itemId: z.string(),
    basedOnVersionId: z.guid().nullable(),
    kind: z.string(),
    content: z.unknown(),
    modelEntryId: z.guid().optional(),
  }),
);
export type PrivateDraft = z.infer<typeof draftsSchema>[number];
