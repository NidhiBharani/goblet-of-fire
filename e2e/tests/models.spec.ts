import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';

test('an admin tests the proxy link and registers a model for a config', async ({ page }) => {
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
  await row.getByRole('link', { name: 'Register' }).click();
  const json = page.getByLabel('Capability JSON');
  await expect(json).toHaveValue(/docs\.litellm\.ai/);
  await expect(page.getByLabel('Context window', { exact: true })).toHaveValue('8192');
  await expect(button('Approve')).toBeDisabled();
  await button('Draft from web').click();
  await page.getByLabel(/Documentation pages/).fill('http://example.test');
  await button('Create web draft').click();
  await expect(page.getByRole('alert')).toContainText('HTTPS');
  await button('Cancel').click();
  const original = await json.inputValue();
  await json.fill('{"kind":,}');
  await page.getByLabel('Reason', { exact: true }).fill('Register proxy settings');
  await page.getByLabel('Max output tokens', { exact: true }).fill('2.5');
  await button('Save version').click();
  await expect(page.getByText(/positive whole number/)).toBeVisible();
  await page.getByLabel('Max output tokens', { exact: true }).fill('1024');
  await button('Save version').click();
  await expect(page.getByRole('alert')).toContainText('position');
  await json.fill(original);
  await page.getByLabel(/Input price/).fill('2');
  await page.getByLabel('Price date').fill('2026-12-27');
  await button('Save version').click();
  await expect(page.getByText('Register proxy settings')).toBeVisible();
  await button('Approve').click();
  await expect(page.getByText('Model approved.')).toBeVisible();
  await page.getByLabel('Reason', { exact: true }).fill('Revised limits');
  await page.getByLabel('Max output tokens', { exact: true }).fill('2048');
  await button('Save version').click();
  await expect(page.getByText('Revised limits')).toBeVisible();
  await page.getByText('Register proxy settings').click();
  await button('Restore version 2').click();
  await page.getByLabel('Reason for restoring').fill('Return to original limit');
  await button('Restore as new version').click();
  await expect(page.getByText(/Version 4 ·/)).toBeVisible();
  await expect(page.getByLabel('Max output tokens', { exact: true })).toHaveValue('1024');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Models' }).click();
  for (const job of ['Judge', 'AI reviewer', 'Default model']) {
    const select = page.getByLabel(job, { exact: true });
    await select.selectOption({ label: 'acme-large-2' });
    await expect(select.locator('option:checked')).toHaveText('acme-large-2');
  }
  await page.getByRole('link', { name: 'deepseek-v4-pro', exact: true }).click();
  await button('Disable').click();
  await expect(page.getByRole('dialog')).toContainText('House config');
  await button('Cancel').click();
  await nav.getByRole('link', { name: 'Experiments' }).click();
  await page.getByLabel('Name').fill('New model options');
  await button('New experiment').click();
  await page.getByLabel('Baseline', { exact: true }).selectOption('House config, version 1');
  await page
    .getByRole('navigation', { name: 'Experiment' })
    .getByRole('link', { name: 'Settings' })
    .click();
  await page.getByLabel('Model, Baseline').selectOption({ label: 'acme-large-2' });
  await expect(page.getByLabel('Model, Baseline').locator('option:checked')).toHaveText(
    'acme-large-2',
  );
});
