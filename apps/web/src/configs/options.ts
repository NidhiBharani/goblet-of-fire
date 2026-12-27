import { refusals, type Options } from '@goblet/api/allowed-options';
import { settingSchema } from '@goblet/api/capabilities';
import { configSettingsSchema, settingNames, type ConfigSettings } from '@goblet/api/config';
import { z } from 'zod';

export const optionsSchema = z.record(
  z.string(),
  z.object({
    allowed: z.boolean(),
    reason: z.string().nullable(),
    type: settingSchema.shape.type.unwrap().nullable(),
    values: z.string().array().nullable(),
    min: z.number().nullable(),
    max: z.number().nullable(),
    default: settingSchema.shape.default.unwrap(),
    onlyWhen: settingSchema.shape.only_when.unwrap().nullable(),
    appliedBy: settingSchema.shape.applied_by.unwrap().nullable(),
    maxCharacters: z.number().nullable(),
  }),
);
export type Pair = { harnessBuildId: string; modelEntryId: string };
export function optionPath(pair: Pair) {
  return (
    '/config-options?harnessBuildId=' + pair.harnessBuildId + '&modelEntryId=' + pair.modelEntryId
  );
}
export const fields = [
  'profiles',
  'thinkingEffort',
  'temperature',
  'maxOutputTokens',
  'memoryMode',
  'skills',
  'tools',
  'stepBudget',
  'tokenBudget',
] as const;
export type Field = keyof ConfigSettings;
export function locked(field: Field, options: Options, settings: ConfigSettings) {
  const option = options[field];
  if (!option) return field === 'profiles' ? null : 'Support is unknown.';
  if (!option.allowed) return option.reason ?? 'Not supported.';
  for (const [other, values] of Object.entries(option.onlyWhen ?? {})) {
    const key = configSettingsSchema.keyof().safeParse(other).data;
    const current = (key ? settings[key] : null) ?? options[other]?.default;
    if (!values.some((v) => v === current))
      return (
        (option.reason ?? 'Conditional setting.') +
        ' Set ' +
        (key ? settingNames[key] : other) +
        ' to ' +
        values.join(' or ') +
        '.'
      );
  }
  return null;
}
/** What is wrong with the value of each setting, in words for its field. */
export function problemsWith(options: Options, settings: ConfigSettings, mostTokens: number) {
  const problems: Partial<Record<string, string>> = {};
  for (const { path, message } of configSettingsSchema.safeParse(settings).error?.issues ?? [])
    problems[String(path[0])] ??= message + '.';
  for (const { setting, reason, instead } of refusals(options, settings))
    problems[setting] ??= reason + ' ' + instead;
  if (settings.tokenBudget > mostTokens)
    problems.tokenBudget ??= `Above the maximum. Use at most ${mostTokens.toLocaleString('en')}.`;
  return problems;
}
export function supportedChanges(before: Options, after: Options) {
  return fields
    .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map((key) => settingNames[key]);
}
export function defaultMemory(options: Options, seeded: boolean) {
  const memory = options.memoryMode;
  if (!memory?.allowed) return 'off';
  if (seeded && (!memory.values || memory.values.includes('on_from_seed'))) return 'on_from_seed';
  return !memory.values || memory.values.includes('on') ? 'on' : 'off';
}
/** Drop incompatible requests when a pair changes. Keep explicit off and never default to shared. */
export function compatible(options: Options, settings: ConfigSettings): ConfigSettings {
  const next = { ...settings };
  const refused = new Set(refusals(options, next).map((r) => r.setting));
  if (refused.has('thinkingEffort') || locked('thinkingEffort', options, next))
    next.thinkingEffort = null;
  if (refused.has('temperature') || locked('temperature', options, next)) next.temperature = null;
  if (refused.has('maxOutputTokens') || locked('maxOutputTokens', options, next))
    next.maxOutputTokens = null;
  if (refused.has('memoryMode') || locked('memoryMode', options, next)) next.memoryMode = 'off';
  if (refused.has('skills') || locked('skills', options, next)) {
    const values = options.skills?.values;
    next.skills = configSettingsSchema.shape.skills.parse(
      options.skills?.allowed && values?.length ? values[0] : undefined,
    );
  }
  if (refused.has('tools') || locked('tools', options, next)) next.tools = null;
  if (refused.has('stepBudget'))
    next.stepBudget = Math.max(
      options.stepBudget?.min ?? 1,
      Math.min(next.stepBudget, options.stepBudget?.max ?? Infinity),
    );
  return next;
}
