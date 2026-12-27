import { defineConfig, devices } from '@playwright/test';

/** What a person meets who only follows the README. It needs a platform of its own. */
export default defineConfig({
  testDir: 'clean-clone',
  globalSetup: './clean-clone.ts',
  // The tests are the steps of one first visit, in their order.
  workers: 1,
  maxFailures: 1,
  forbidOnly: Boolean(process.env['CI']),
  reporter: 'list',
  // Several of these run on one machine at once, so a page may be slow to change.
  expect: { timeout: 15_000 },
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env['PLATFORM_URL'] ?? '',
    trace: 'retain-on-failure',
  },
});
