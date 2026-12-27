import type { Setting } from '@goblet/api/capabilities';

export function label(key: string) {
  return key.charAt(0).toUpperCase() + key.slice(1).replaceAll('_', ' ');
}

export function values(setting: Setting) {
  if (setting.support === 'unknown') return 'Unknown';
  if (setting.support === 'no') return setting.reason ?? 'Not available';
  if (setting.fixed !== undefined) return String(setting.fixed);
  if (setting.values?.length) return setting.values.join(', ').replaceAll('_', ' ');
  if (setting.max != null)
    return (setting.min == null ? 'Up to ' : String(setting.min) + ' to ') + String(setting.max);
  if (setting.default != null) return String(setting.default) + ' by default';
  if (setting.min != null) return 'At least ' + String(setting.min);
  return setting.applied_by === 'gateway'
    ? 'Set by the model gateway'
    : (setting.reason ?? 'Supported');
}
