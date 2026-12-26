import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  globalSetup: './global-setup.ts',
  // Every test shares one running platform.
  workers: 1,
  forbidOnly: Boolean(process.env['CI']),
  reporter: 'list',
  use: { baseURL: process.env['PLATFORM_URL'] ?? '', trace: 'retain-on-failure' },
  projects: [
    // Sets the admin's password, so it runs before anything that signs in as the admin.
    { name: 'first admin', testMatch: 'first-admin.spec.ts', use: devices['Desktop Chrome'] },
    {
      name: 'chromium',
      testIgnore: 'first-admin.spec.ts',
      dependencies: ['first admin'],
      use: devices['Desktop Chrome'],
    },
  ],
});
