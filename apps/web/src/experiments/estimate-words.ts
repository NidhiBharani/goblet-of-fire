import type { Estimate } from '@goblet/api/estimate';

export const sayTokens = (tokens: number) =>
  `${tokens.toLocaleString('en', { maximumFractionDigits: 0 })} tokens`;

/** Seconds, as "3 h 10 min" or "1 min 1 s". A run of hours is not told to the second. */
export function sayDuration(seconds: number): string {
  const total = seconds < 3600 ? Math.ceil(seconds) : Math.ceil(seconds / 60) * 60;
  const parts = [
    [Math.floor(total / 3600), 'h'],
    [Math.floor((total % 3600) / 60), 'min'],
    [total % 60, 's'],
  ] as const;
  return (
    parts
      .filter(([amount]) => amount > 0)
      .map(([amount, unit]) => `${String(amount)} ${unit}`)
      .join(' ') || '0 s'
  );
}

/** A time left is a guess, so it is told to the minute. */
export const sayMinutes = (ms: number) => sayDuration(Math.max(1, Math.ceil(ms / 60_000)) * 60);

export const sourceWords: Record<Estimate['configs'][number]['source'], string> = {
  'platform default': 'Platform default',
  'earlier trials': 'Average of earlier trials',
};
