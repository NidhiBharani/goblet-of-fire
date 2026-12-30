import { defineConfig } from '@playwright/test';
import { base } from './playwright.base.js';

export default defineConfig({
  ...base,
  testDir: 'tests',
  globalSetup: './global-setup.ts',
  // No dependencies. Each project can be selected without running any other project.
  projects: [
    { name: 'admin journey', testMatch: 'admin-journey.spec.ts' },
    { name: 'chromium', testIgnore: ['admin-journey.spec.ts', 'left-behind.spec.ts'] },
    { name: 'left behind', testMatch: 'left-behind.spec.ts' },
  ],
});
