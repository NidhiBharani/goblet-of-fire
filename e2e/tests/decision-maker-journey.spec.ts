import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';

test('a Decision maker goes from the dashboard to the runs for the project', async ({ page }) => {
  await signIn(page, 'decision maker');
  const navigation = page.getByRole('navigation', { name: 'Main' });
  await navigation.getByRole('link', { name: 'Dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
  await navigation.getByRole('link', { name: 'Experiments', exact: true }).click();
  await page.getByRole('link', { name: 'Runs', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Runs', level: 1 })).toBeVisible();
});
