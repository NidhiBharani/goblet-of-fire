import { type Page } from '@playwright/test';
import { z } from 'zod';
import { answer, withId } from './answers.js';

/** The models the platform offers, each with its current version. */
export async function modelEntries(page: Page) {
  const entry = z.object({ name: z.string(), currentVersion: withId });
  return answer(await page.request.get('/api/model-entries'), z.array(entry));
}

/** The installed harness releases. */
export async function harnessBuilds(page: Page) {
  const build = withId.extend({ name: z.string() });
  return answer(await page.request.get('/api/harness-builds'), z.array(build));
}
