import { defineConfig } from '@playwright/test';
import { base } from './playwright.base.js';

/** What a person meets who only follows the README. It needs a platform of its own. */
export default defineConfig({
  ...base,
  testDir: 'clean-clone',
  globalSetup: './clean-clone.ts',
});
