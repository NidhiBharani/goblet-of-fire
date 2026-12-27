import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  globalSetup: './global-setup.ts',
  // Every test shares one running platform.
  workers: 1,
  forbidOnly: Boolean(process.env['CI']),
  reporter: 'list',
  // Several of these run on one machine at once, so a page may be slow to change.
  expect: { timeout: 15_000 },
  use: { baseURL: process.env['PLATFORM_URL'] ?? '', trace: 'retain-on-failure' },
  projects: [
    // Sets the admin's password, so it runs before anything that signs in as the admin.
    {
      name: 'admin journey',
      testMatch: 'admin-journey.spec.ts',
      teardown: 'left behind',
      use: devices['Desktop Chrome'],
    },
    // Runs once every other test is over.
    { name: 'left behind', testMatch: 'left-behind.spec.ts' },
    {
      name: 'chromium',
      testIgnore: ['admin-journey.spec.ts', 'left-behind.spec.ts'],
      dependencies: ['admin journey'],
      use: devices['Desktop Chrome'],
    },
  ],
});
