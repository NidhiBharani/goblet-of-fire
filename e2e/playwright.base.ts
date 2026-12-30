import { devices, type PlaywrightTestConfig } from '@playwright/test';

/** What both configs share. */
export const base: PlaywrightTestConfig = {
  workers: 1,
  forbidOnly: Boolean(process.env['CI']),
  reporter: process.env['GOF_TIMES'] ? [['list'], ['./timings.ts']] : 'list',
  // Several of these run on one machine at once, so a page may be slow to change.
  expect: { timeout: 15_000 },
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env['PLATFORM_URL'] ?? '',
    trace: 'retain-on-failure',
  },
};
