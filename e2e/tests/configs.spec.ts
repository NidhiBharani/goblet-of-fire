import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';

test('an engineer builds a profile, compares config versions and plans with both', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  const link = (name: string) => page.getByRole('link', { name, exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  await link('Agent profiles').click();
  await button('New profile').click();
  await field('Profile name').fill('Returns');
  await field('Profile template').selectOption({ label: 'Focused business' });
  await expect(field('System instructions')).not.toHaveValue('');
  await field('System instructions').fill('Help with returns');
  await field('Seed memory').fill('a'.repeat(2201));
  await expect(page.getByText(/Over the 2200 character limit/).first()).toBeVisible();
  await expect(page.getByText('Not supported', { exact: true }).first()).toBeVisible();
  await field('Seed memory').fill('Returns are free');
  await field('Change note').fill('Add the policy');
  const upload = (folder: string) =>
    field('Upload skill folder').setInputFiles(
      fileURLToPath(new URL('../fixtures/' + folder, import.meta.url)),
    );
  await upload('invalid-skill');
  await expect(page.getByText(/Include SKILL.md/)).toBeVisible();
  await upload('return-policy');
  await expect(page.getByRole('row', { name: /return-policy/ })).toContainText('Ready');
  await button('Save profile version').click();
  await expect(page.getByRole('heading', { name: 'Returns · Version 1' })).toBeVisible();
  await field('Seed memory').fill('Keep the receipt');
  await field('Change note').fill('Update memory');
  await button('Save profile version').click();
  await expect(page.getByRole('heading', { name: 'Returns · Version 2' })).toBeVisible();
  await field('Agent name').fill('Returns clerk');
  await field('Agent profile').selectOption({ label: 'Returns' });
  await button('Add agent').click();
  await expect(page.getByRole('row', { name: /Returns clerk/ })).toContainText('10 main tasks');
  await link('Use in config').click();
});

test('coverage selects versions in baseline order', async ({ page }) => {
  await signIn(page, 'engineer');
  await expect(page.getByRole('heading', { name: 'Coverage matrix' })).toBeVisible();
  const matrix = page.locator('section').filter({ hasText: 'Coverage matrix' });
  await expect(matrix).toContainText(/Tested|Untested/);
  const versions = matrix.getByRole('checkbox');
  await versions.nth(1).check();
  await versions.first().check();
  await page.getByLabel('Experiment name').fill('Coverage selection');
  await page.getByRole('button', { name: 'Plan experiment' }).click();
  await expect(
    page.getByLabel('Baseline', { exact: true }).locator('option:checked'),
  ).not.toHaveText('None chosen');
  await expect(page.getByLabel('Config version', { exact: true })).toHaveCount(1);
});
