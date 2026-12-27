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
