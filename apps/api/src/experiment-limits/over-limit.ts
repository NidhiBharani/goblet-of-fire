import { limitNames, type LimitsInForce, type numberLimits } from './experiment-limits.schema.js';

/** Why an experiment may not use this much, with the limit and who set it. */
export function reasonOverLimit(
  { limits, lastSet }: LimitsInForce,
  limit: (typeof numberLimits)[number],
  asked: number,
): string | undefined {
  // On a page, a field that is being filled in can hold no number.
  if (Number.isNaN(asked) || asked <= limits[limit]) return undefined;
  const shown = (value: number) => value.toLocaleString('en');
  const setBy = lastSet[limit].by ?? 'the platform';
  return `${limitNames[limit]}: ${shown(asked)} asked for, at most ${shown(limits[limit])}, set by ${setBy}`;
}
