import { expect, test } from '@playwright/test';
import { setupLog, services } from '../compose.js';

test('the platform starts from .env.example as it is, and shows the sign-in page', async ({
  page,
}) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
  expect(setupLog()).toMatch(/http:\/\/localhost:\d+\/start\/\S+/);
  expect(services()).not.toContain('canned-model');
});
