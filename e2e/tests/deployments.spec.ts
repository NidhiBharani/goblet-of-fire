import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';

test('an Engineer changes and restores Chat independently of the API deployment', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Chat and API', exact: true }).click();
  await page.getByRole('link', { name: 'Deployments', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const confirm = async () => {
    await dialog.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  };
  for (const channel of ['Chat', 'API']) {
    await page.getByRole('button', { name: 'New deployment' }).click();
    await dialog.getByLabel('Deployment name').fill('Refunds ' + channel);
    await dialog.getByLabel('Channel').selectOption({ label: channel });
    await dialog.getByLabel('Config version').selectOption({ label: 'House config v1' });
    await dialog.getByLabel('Enable deployment').check();
    await confirm();
  }
  const chat = page.getByRole('row').filter({ hasText: 'Refunds Chat' });
  const api = page.getByRole('row').filter({ hasText: 'Refunds API' });
  await chat.getByRole('button', { name: 'Switch version' }).click();
  await dialog.getByLabel('Config version').selectOption({ label: 'Script tools v1' });
  await confirm();
  await expect(chat).toContainText('Script tools v1');
  await expect(api).toContainText('House config v1');
  await chat.getByRole('button', { name: 'Edit limits' }).click();
  await dialog.getByLabel('Calls per minute').fill('7');
  await confirm();
  await expect(chat).toContainText('7/min');
  await chat.getByRole('button', { name: 'History' }).click();
  const history = page.getByRole('region', { name: 'Deployment history' });
  await history.getByRole('button', { name: 'Restore' }).click();
  await confirm();
  await expect(chat).toContainText('House config v1');
  await expect(history).toContainText('Restored');
  await api.getByRole('button', { name: 'Disable' }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(api.getByText('Enabled', { exact: true })).toBeVisible();
  await api.getByRole('button', { name: 'Disable' }).click();
  await confirm();
  await expect(api.getByText('Disabled', { exact: true })).toBeVisible();
  await expect(chat.getByText('Enabled', { exact: true })).toBeVisible();
  await expect(chat).toContainText('7/min');
  const root = new URL(page.url()).pathname.replace(/\/deployments$/, '');
  await page.goto(root + '/dashboard');
  await expect(chat).toContainText('0 of 7');
  await expect(api).toContainText('Disabled');
  await chat.getByRole('link', { name: 'Refunds Chat' }).click();
  await expect(history).toContainText('Refunds Chat · Chat');
  await signIn(page, 'decision maker');
  await page.goto(root + '/dashboard');
  await expect(api).toContainText('House config v1');
  await expect(api.getByRole('link', { name: 'API access' })).toHaveCount(0);
});
