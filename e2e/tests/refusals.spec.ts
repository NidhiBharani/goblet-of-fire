import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';

test('someone with no role sees only that access is pending, and can sign out', async ({
  page,
}) => {
  await signIn(page, 'no role');
  await expect(page.getByRole('heading', { name: 'Access pending' })).toBeVisible();
  await page.goto('/setup');
  await expect(page.getByRole('heading', { name: 'Access pending' })).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();

  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.goto('/access-pending');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});
