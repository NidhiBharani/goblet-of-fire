import { test, expect, type Page } from '@playwright/test';
import { signIn } from '../sign-in.js';
import { resultOf } from '../trial-page.js';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
test('an engineer keeps optional email choices and has no admin controls', async ({ page }) => {
  await signIn(page, 'engineer');
  await link(page, 'People').click();
  await expect(page.getByRole('heading', { name: 'Members' })).toBeVisible();
  await expect(button(page, 'Create role')).toHaveCount(0);
  await expect(link(page, 'View all')).toHaveCount(0);
  await link(page, 'Configs').click();
  await link(page, 'House config').click();
  await expect(page.getByRole('heading', { name: 'House config' })).toBeVisible();
  await expect(button(page, 'Archive')).toHaveCount(0);
  await expect(button(page, 'Delete')).toHaveCount(0);
  await page.getByRole('link', { name: /^Account of/ }).click();
  await expect(page.getByText('Required', { exact: true })).toHaveCount(4);
  const shared = page.getByRole('checkbox', { name: 'Shared pages' });
  await shared.click();
  await expect(shared).not.toBeChecked();
  await page.reload();
  await expect(shared).not.toBeChecked();
  await shared.click();
  await expect(shared).toBeChecked();
});

test('an admin gives a custom role and follows changes in the activity log', async ({ page }) => {
  await signIn(page, 'admin');
  await link(page, 'People').click();
  const row = (text: string) => page.getByRole('row').filter({ hasText: text });
  const role = 'Evidence reader';
  const member = row('engineer@test.example').filter({ hasNotText: 'second-engineer' });
  const roles = page.getByRole('region', { name: 'Roles', exact: true });
  const custom = roles.getByRole('row').filter({ hasText: role });
  const engineer = roles.getByRole('row').filter({ hasText: 'Engineer' });
  await expect(engineer).toContainText('Fixed');
  await engineer.getByRole('button', { name: 'Copy' }).click();
  await expect(page.getByLabel('Set up, tune and start experiments')).toBeChecked();
  await expect(page.getByLabel('Applies to: Rescore saved replies')).toHaveValue('own');
  await expect(page.getByLabel('Create custom roles')).toHaveCount(0);
  await button(page, 'Cancel').click();
  await button(page, 'Create role').click();
  await page.getByLabel('Role name').fill(role);
  await page.getByLabel(/See experiments, verdicts/).check();
  await button(page, 'Save role').click();
  await expect(custom).toBeVisible();
  await expect(page.getByLabel('Role', { exact: true }).getByText(role)).toHaveCount(1);
  await member.getByRole('button', { name: 'Edit roles' }).click();
  await page.getByLabel(role).check();
  await button(page, 'Save roles').click();
  await expect(member).toContainText(role);
  await custom.getByRole('button', { name: 'Delete role' }).click();
  await expect(roles.getByRole('alert')).toContainText('This role is in use.');
  await expect(roles.getByRole('alert')).toContainText('Held by Engineer');
  await member.getByRole('button', { name: 'Edit roles' }).click();
  await page.getByLabel(role).uncheck();
  await button(page, 'Save roles').click();
  await expect(member).not.toContainText(role);
  await custom.getByRole('button', { name: 'Delete role' }).click();
  await expect(custom).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Recent activity' })).toContainText(role);
  await expect(page.getByRole('region', { name: 'Recent activity' })).not.toContainText(
    'signed in',
  );
  const draft = 'Cleanup example';
  await link(page, 'Experiments').click();
  await button(page, 'New experiment').click();
  await page.getByRole('dialog').getByLabel('Name', { exact: true }).fill(draft);
  await button(page, 'Create draft').click();
  await button(page, 'Archive').click();
  await expect(button(page, 'Restore')).toBeVisible();
  await expect(button(page, 'Lock plan and run')).toHaveCount(0);
  await link(page, 'Project settings').click();
  const cleanup = page.getByRole('region', { name: 'Archive and cleanup' });
  const item = cleanup.getByRole('row').filter({ hasText: draft });
  await item.getByRole('button', { name: 'Restore' }).click();
  await expect(item).toHaveCount(0);
  await cleanup.getByRole('button', { name: 'Unused' }).click();
  await item.getByRole('button', { name: 'Delete' }).click();
  await button(page, 'Cancel').click();
  await item.getByRole('button', { name: 'Delete' }).click();
  await button(page, 'Confirm deletion').click();
  await expect(item).toHaveCount(0);
  await link(page, 'Agent profiles').click();
  const agent = row('File analyst');
  await agent.getByRole('button', { name: 'Delete' }).click();
  await button(page, 'Confirm deletion').click();
  const dependency = page
    .getByRole('dialog')
    .getByRole('link', { name: 'Order total', exact: true });
  await expect(dependency).toHaveAttribute('href', /\/tasks\/[^/]+\/versions$/);
  await button(page, 'Close').click();
  await link(page, 'People').click();
  await link(page, 'View all').click();
  for (const action of ['Item archived', 'Item restored', 'Item deleted']) {
    await expect(row(action).filter({ hasText: draft })).toBeVisible();
  }
  await expect(row('Signed in').first()).toBeVisible();
  await expect(row('Role saved').filter({ hasText: role })).toBeVisible();
  await expect(row('Role given').filter({ hasText: role })).toContainText('Engineer');
  await page.getByLabel('Person', { exact: true }).selectOption({ label: 'Mara' });
  await page.getByLabel('Action', { exact: true }).selectOption('role_given');
  await page.getByLabel('From (UTC)').fill(new Date().toISOString().slice(0, 10));
  await expect(row('Role given').filter({ hasText: role })).toBeVisible();
  await expect(row('Role saved')).toHaveCount(0);
});

test('Setup leads from a recorded verdict to a failed trial without a proxy key', async ({
  page,
}) => {
  await signIn(page, 'admin');
  const checklist = page.getByRole('region', { name: 'Setup checklist' });
  await expect(checklist.getByRole('rowheader')).toHaveCount(6);
  await expect(page.getByRole('region', { name: 'Services' }).getByRole('rowheader')).toHaveCount(
    8,
  );
  await expect(page.getByText(/items? needs? action/)).toBeVisible();
  await checklist
    .getByRole('row')
    .filter({ hasText: 'Email' })
    .getByRole('button', { name: 'Configure' })
    .click();
  await expect(page.getByLabel('Server', { exact: true })).toBeFocused();
  await expect(page.getByRole('heading', { name: 'LiteLLM proxy' })).toBeVisible();
  await link(page, 'Open demo experiment').click();
  await expect(page.getByText('Better', { exact: true }).first()).toBeVisible();
  await link(page, 'Plan').click();
  await expect(page.getByRole('region', { name: 'Configs' })).toContainText('Not recorded');
  await link(page, 'Settings').click();
  await expect(page.getByText('The settings of the configs were not recorded.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Execution' })).toContainText('Concurrent trials');
  await link(page, 'Report').click();
  await expect(page.getByText('Demo · canned model', { exact: true })).toBeVisible();
  await expect(page.getByText(/Published · version/)).toBeVisible();
  await expect(link(page, 'Edit draft')).toHaveCount(0);
  await link(page, 'Results').click();
  await link(page, 'Failed trials').click();
  const failed = page.getByRole('row').filter({ hasText: 'Failed' }).first();
  await expect(failed).toContainText('Demo');
  await failed.getByRole('link', { name: /Trial \d+/ }).click();
  await expect(resultOf(page)).toContainText('Failed');
  await expect(
    page.getByText(/Recorded with a real harness and the canned model\. Read-only/),
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Timeline' }).getByRole('list').first(),
  ).toBeVisible();
  await expect(button(page, 'Share')).toHaveCount(0);
});
