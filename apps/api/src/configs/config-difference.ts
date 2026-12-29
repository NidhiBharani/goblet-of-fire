import {
  configSettingsSchema,
  settingNames,
  type ConfigSettings,
  type ConfigVersionAnswer,
} from './config.schema.js';

/** What two config versions can differ in. Another harness has versions of its own, so it is one. */
export const configParts = [
  'harness',
  'harnessVersion',
  'model',
  ...configSettingsSchema.keyof().options,
  'modelEntryVersionId',
  'instructions',
  'skillVersionIds',
  'seedMemoryVersionId',
] as const;
export type ConfigPart = (typeof configParts)[number];

export const configPartNames: Record<ConfigPart, string> = {
  harness: 'Harness',
  harnessVersion: 'Harness version',
  model: 'Model',
  ...settingNames,
  modelEntryVersionId: 'Model entry version',
  instructions: 'Instructions',
  skillVersionIds: 'Skill versions',
  seedMemoryVersionId: 'Seed memory',
};

interface Compared extends Pick<ConfigVersionAnswer, 'modelEntryVersionId' | 'harnessSettings'> {
  harness: ConfigVersionAnswer['harness'];
  model: string;
  settings: ConfigSettings;
}

/** A version can only be held fixed within the same model or harness. */
export function comparableParts(one: Compared, other: Compared): ConfigPart[] {
  return configParts.filter((part) => {
    switch (part) {
      case 'harnessVersion':
        return one.harness.name === other.harness.name;
      case 'modelEntryVersionId':
        return (
          one.model === other.model && !!one.modelEntryVersionId && !!other.modelEntryVersionId
        );
      case 'instructions':
      case 'skillVersionIds':
      case 'seedMemoryVersionId':
        return !!one.harnessSettings && !!other.harnessSettings;
      case 'profiles':
        return !one.harnessSettings || !other.harnessSettings;
      default:
        return true;
    }
  });
}

/** The one place that says what differs between two config versions. */
export function differencesBetween(one: Compared, other: Compared): ConfigPart[] {
  return comparableParts(one, other).filter(
    (part) => JSON.stringify(value(one, part)) !== JSON.stringify(value(other, part)),
  );
}

export function findingFor(parts: ConfigPart[]) {
  if (parts.length === 0) return 'matches';
  return parts.length === 1 ? 'one difference' : 'several differences';
}

function value(config: Compared, part: ConfigPart) {
  if (part === 'timeoutSeconds') return config.settings.timeoutSeconds ?? null;
  if (part === 'harness') return config.harness.name;
  if (part === 'harnessVersion') return config.harness.version;
  if (part === 'model') return config.model;
  if (part === 'modelEntryVersionId') return config.modelEntryVersionId ?? null;
  if (part === 'instructions' || part === 'skillVersionIds' || part === 'seedMemoryVersionId')
    return config.harnessSettings?.[part] ?? null;
  return config.settings[part];
}

export interface ForcedSetting {
  setting: string;
  reason: string;
}

/** A setting is forced if one side cannot use the other side's value. */
export function compareConfigs(one: Compared, other: Compared, forced: ForcedSetting[] = []) {
  const parts = differencesBetween(one, other);
  const finding = findingFor(parts);
  const differences = parts.map((part) => ({
    part,
    name: configPartNames[part],
    from: value(one, part),
    to: value(other, part),
    forced: forced.find((item) => item.setting === part)?.reason ?? null,
  }));
  return {
    differences,
    finding,
    warning: parts.length > 1 ? 'Several things changed. The cause cannot be isolated.' : null,
  };
}
export type ConfigDifferences = ReturnType<typeof compareConfigs>;
