import { channels } from '../channel-pair.js';
import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';

test('an Engineer changes and restores Chat independently of the API deployment', async ({
  page,
}) => {
  const { root, pair, harness } = await channels(page, 'Support');
  const alternate = await harness('Short answers', 8);
  const destination = (channel: string) => root + '/' + channel.toLowerCase() + '-deployments';
  const dialog = page.getByRole('dialog');
  const confirm = async () => {
    await dialog.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  };
  for (const channel of ['Chat', 'API']) {
    await page.goto(destination(channel));
    await expect(
      page.getByRole('heading', { name: channel + ' Deployments', exact: true }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'New deployment' }).click();
    await dialog.getByLabel('Deployment name').fill('Refunds ' + channel);
    await dialog.getByLabel('Model config version').selectOption(pair.modelConfigVersionId);
    await dialog.getByLabel('Harness config version').selectOption(pair.harnessConfigVersionId);
    await expect(dialog).toContainText('Not evaluated');
    await dialog.getByLabel('Enable deployment').check();
    await confirm();
  }
  const chat = page.getByRole('row').filter({ hasText: 'Refunds Chat' });
  const api = page.getByRole('row').filter({ hasText: 'Refunds API' });
  await expect(chat).toHaveCount(0);
  await expect(api).toContainText('Support v1 / Support v1');
  await page.goto(destination('chat'));
  await expect(api).toHaveCount(0);
  await chat.getByRole('button', { name: 'Refunds Chat', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Rename' })).toBeVisible();
  await dialog.getByLabel('Harness config version').selectOption(alternate);
  await expect(dialog.getByLabel('Model config version')).toHaveValue(pair.modelConfigVersionId);
  await confirm();
  await expect(chat).toContainText('Support v1 / Short answers v1');
  await chat.getByRole('button', { name: 'Edit limits' }).click();
  await dialog.getByLabel('Calls per minute').fill('7');
  await confirm();
  await expect(chat).toContainText('7/min');
  await chat.getByRole('button', { name: 'History' }).click();
  const history = page.getByRole('region', { name: 'Deployment history' });
  await history.getByRole('button', { name: 'Restore' }).click();
  await confirm();
  await expect(chat).toContainText('Support v1 / Support v1');
  await expect(history).toContainText('Restored');
  await page.goto(destination('api'));
  await expect(api).toContainText('Support v1 / Support v1');
  await api.getByRole('button', { name: 'Disable' }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(api.getByText('Enabled', { exact: true })).toBeVisible();
  await api.getByRole('button', { name: 'Disable' }).click();
  await confirm();
  await expect(api.getByText('Disabled', { exact: true })).toBeVisible();
  await page.goto(destination('chat'));
  await expect(chat.getByText('Enabled', { exact: true })).toBeVisible();
  await expect(chat).toContainText('7/min');
  await page.goto(root + '/dashboard');
  await expect(chat).toContainText('0 of 7');
  await expect(api).toContainText('Disabled');
  await chat.getByRole('link', { name: 'Refunds Chat' }).click();
  await expect(history).toContainText('Refunds Chat · Chat');
  await signIn(page, 'decision maker');
  await page.goto(root + '/dashboard');
  await expect(api).toContainText('Support v1 / Support v1');
  await expect(api.getByRole('link', { name: 'API access' })).toHaveCount(0);
});
