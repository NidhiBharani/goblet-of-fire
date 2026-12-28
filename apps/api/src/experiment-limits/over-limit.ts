import {
  limitNames,
  type LimitName,
  type LimitsInForce,
  type numberLimits,
} from './experiment-limits.schema.js';

/** Why an experiment may not use this much, with the limit and who set it. */
export function reasonOverLimit(
  { limits, lastSet }: LimitsInForce,
  limit: (typeof numberLimits)[number],
  asked: number,
): string | undefined {
  // On a page, a field that is being filled in can hold no number.
  if (Number.isNaN(asked) || asked <= limits[limit]) return undefined;
  const shown = (value: number) => value.toLocaleString('en', { maximumSignificantDigits: 17 });
  return `${limitNames[limit]}: ${shown(asked)} asked for, at most ${shown(limits[limit])}, set by ${whoSet(lastSet, limit)}`;
}

/** Why an experiment may not open an address, with who set the list. The address is tidy. */
export function reasonNotListed(
  { limits, lastSet }: LimitsInForce,
  address: string,
): string | undefined {
  if (limits.addresses.includes(address)) return undefined;
  return `${limitNames.addresses}: ${address} is not on the list, set by ${whoSet(lastSet, 'addresses')}`;
}

export function whoSet(lastSet: LimitsInForce['lastSet'], limit: LimitName): string {
  return lastSet[limit].by ?? 'the platform';
}
