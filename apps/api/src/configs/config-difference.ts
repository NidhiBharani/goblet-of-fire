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
] as const;
export type ConfigPart = (typeof configParts)[number];

export const configPartNames: Record<ConfigPart, string> = {
  harness: 'Harness',
  harnessVersion: 'Harness version',
  model: 'Model',
  ...settingNames,
};

interface Compared {
  harness: ConfigVersionAnswer['harness'];
  model: string;
  settings: ConfigSettings;
}

/** The one place that says what differs between two config versions. */
export function differencesBetween(one: Compared, other: Compared): ConfigPart[] {
  const sameHarness = one.harness.name === other.harness.name;
  const differs: Partial<Record<ConfigPart, boolean>> = {
    harness: !sameHarness,
    harnessVersion: sameHarness && one.harness.version !== other.harness.version,
    model: one.model !== other.model,
  };
  for (const setting of configSettingsSchema.keyof().options) {
    differs[setting] =
      JSON.stringify(one.settings[setting]) !== JSON.stringify(other.settings[setting]);
  }
  return configParts.filter((part) => differs[part]);
}

export function findingFor(parts: ConfigPart[]) {
  if (parts.length === 0) return 'matches';
  return parts.length === 1 ? 'one difference' : 'several differences';
}

function value(config: Compared, part: ConfigPart) {
  if (part === 'harness') return config.harness.name;
  if (part === 'harnessVersion') return config.harness.version;
  if (part === 'model') return config.model;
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
