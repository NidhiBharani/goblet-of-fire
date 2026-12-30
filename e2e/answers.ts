import { expect, type APIResponse } from '@playwright/test';
import { z } from 'zod';

export const withId = z.object({ id: z.string() });
export const withVersionId = z.object({ versionId: z.string() });
export const withState = z.object({ state: z.string() });

/** The answer of a call that must succeed, as far as it is read. */
export async function answer<T>(response: APIResponse, schema: z.ZodType<T>): Promise<T> {
  expect(response.ok(), await response.text()).toBe(true);
  return schema.parse(await response.json());
}

/** The entry of a list with this name. */
export function named<T extends { name: string }>(entries: T[], name: string): T {
  const found = entries.find((entry) => entry.name === name);
  if (!found) throw new Error('Missing ' + name);
  return found;
}
