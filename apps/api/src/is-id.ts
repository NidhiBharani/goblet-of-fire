import { z } from 'zod';

/** PostgreSQL fails on an id that is not one, so one from an address is checked first. */
export function isId(value: unknown): value is string {
  return z.guid().safeParse(value).success;
}
