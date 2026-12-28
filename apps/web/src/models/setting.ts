import { settingNames } from '@goblet/api/config';
import type { Setting } from '@goblet/api/capabilities';
import { skillModes } from '../configs/library';
import { inWords } from '../ui/words';

/** The settings whose values are a number of tokens. */
const inTokens = ['context_window', 'max_output_tokens'];

/** What a setting of the capability map allows, in words. */
export function values(setting: Setting, name = ''): string {
  const unit = inTokens.includes(name) ? ' tokens' : '';
  const figure = (value: number) => value.toLocaleString('en', { maximumFractionDigits: 10 });
  if (setting.support === 'unknown') return 'Unknown';
  if (setting.support === 'no') return setting.reason ?? 'Not available';
  if (setting.fixed !== undefined) return figure(setting.fixed) + unit;
  if (name === 'skills' && setting.values?.length) {
    const modes = new Map(Object.entries(skillModes));
    return setting.values.map((mode) => modes.get(mode) ?? inWords(mode)).join(', ');
  }
  if (setting.values?.length) return inWords(setting.values.join(', '));
  if (setting.max != null)
    return (
      (setting.min == null ? 'Up to ' : figure(setting.min) + ' to ') + figure(setting.max) + unit
    );
  if (typeof setting.default === 'number') return figure(setting.default) + unit + ' by default';
  if (typeof setting.default === 'boolean') return (setting.default ? 'On' : 'Off') + ' by default';
  if (setting.default != null) return inWords(setting.default) + ' by default';
  if (setting.min != null) {
    return 'At least ' + figure(setting.min) + (setting.min === 1 ? unit.replace(/s$/, '') : unit);
  }
  return setting.applied_by === 'gateway'
    ? 'Set by the model gateway'
    : (setting.reason ?? 'Supported');
}

/** An adapter spells a setting in code: "memory_mode" has the name it has in a config, "Memory". */
export function settingName(code: string): string {
  const key = code.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
  return Object.entries(settingNames).find(([known]) => known === key)?.[1] ?? inWords(code);
}
