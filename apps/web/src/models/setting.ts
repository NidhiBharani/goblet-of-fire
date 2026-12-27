import type { Setting } from '@goblet/api/capabilities';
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
