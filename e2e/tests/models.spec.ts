import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';

test('an admin tests the proxy link and discovers the canned models', async ({ page }) => {
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Models' }).click();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Proxy link').click();
  await expect(page.getByLabel('Proxy key')).toHaveValue('');
  await button('Test link').click();
  await expect(page.getByRole('dialog')).toContainText('Connected to the proxy link.');
  await button('Cancel').click();
  await button('Sync models').click();
  const row = page.getByRole('row').filter({ hasText: 'acme-large-2' });
  await expect(row).toContainText('Unknown');
  await expect(page.getByText(/Last synced/)).not.toContainText('never');
  await expect(row.getByRole('link', { name: 'Register' })).toBeVisible();
});
