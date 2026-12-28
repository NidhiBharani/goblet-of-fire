import { configSettingsSchema, type ConfigSettings } from '@goblet/api/config';
import { refusals } from '@goblet/api/allowed-options';
import { composition, harnessText } from '../ui/words';
import type { Choices } from './answers';

export interface Selection {
  harnessBuildId: string;
  modelEntryId: string;
  settings: ConfigSettings;
  configVersionId: string;
}
/** What answers in a chat or the API, in one line. */
export function madeOf(config: { harness: string; model: string; settings: ConfigSettings }) {
  return composition(harnessText(config.harness), config.model, config.settings.memoryMode);
}
export function selection(options: Choices, id: string): Selection {
  const saved = options.configs.find((c) => c.configVersionId === id);
  const pair = options.pairs.find((p) => !p.reason) ?? options.pairs[0];
  return {
    harnessBuildId: saved?.harnessBuildId ?? pair?.harnessBuildId ?? '',
    modelEntryId: saved?.modelEntryId ?? pair?.modelEntryId ?? '',
    configVersionId: id,
    settings: configSettingsSchema.parse(
      saved?.settings ?? {
        temperature: null,
        thinkingEffort: null,
        maxOutputTokens: null,
        stepBudget: 30,
        tokenBudget: 200000,
      },
    ),
  };
}
export function pairFor(options: Choices, setup: Selection) {
  return options.pairs.find(
    (p) => p.harnessBuildId === setup.harnessBuildId && p.modelEntryId === setup.modelEntryId,
  );
}
export function problem(options: Choices, setup: Selection) {
  const profiles = setup.settings.profiles;
  if (profiles.mode === 'each_agents_own')
    return 'This older config used different profiles. Choose one profile version or No profile.';
  if (profiles.mode === 'named') {
    const selected = profileNames(options).find((p) => p.id === profiles.profileVersionId);
    if (!selected) return 'This profile is unavailable. Choose another profile or No profile.';
    const reason = selected.refusals[setup.harnessBuildId];
    if (reason) return reason;
  }
  if (setup.configVersionId) {
    const saved = options.configs.find((c) => c.configVersionId === setup.configVersionId);
    return saved ? saved.reason : 'This config version is unavailable. Choose another config.';
  }
  const pair = pairFor(options, setup);
  if (!pair) return 'Choose an available harness and model.';
  if (pair.reason) return pair.reason;
  const parsed = configSettingsSchema.safeParse(setup.settings);
  if (!parsed.success) return parsed.error.issues[0]?.message ?? 'Check the settings.';
  const first = refusals(pair.options, parsed.data)[0];
  return first ? first.reason + ' ' + first.instead : null;
}
export function profileNames(options: Choices) {
  return options.profiles.flatMap((p) =>
    p.versions.map((v) => ({
      id: v.id,
      name: p.name + ' v' + String(v.number),
      refusals: v.refusals,
    })),
  );
}
