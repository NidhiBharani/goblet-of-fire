import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  globalSetup: './global-setup.ts',
  workers: 1,
  forbidOnly: Boolean(process.env['CI']),
  reporter: process.env['GOF_TIMES'] ? [['list'], ['./timings.ts']] : 'list',
  expect: { timeout: 15_000 },
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env['PLATFORM_URL'] ?? '',
    trace: 'retain-on-failure',
  },
  // No dependencies. Each project can be selected without running any other project.
  projects: [
    { name: 'admin journey', testMatch: 'admin-journey.spec.ts' },
    { name: 'chromium', testIgnore: ['admin-journey.spec.ts', 'left-behind.spec.ts'] },
    { name: 'left behind', testMatch: 'left-behind.spec.ts' },
  ],
});
