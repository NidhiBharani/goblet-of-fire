import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';

test('an admin sets a project budget and defaults, then changes and resets a draft', async ({
  page,
}) => {
  await signIn(page, 'admin');
  const link = (name: string) => page.getByRole('link', { name, exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await link('Project settings').click();
  await button('New project').click();
  await page.getByLabel('Project name').fill('Trial defaults');
  await button('Create project').click();
  await expect(page).toHaveURL(/\/harness-configs$/);
  await link('Project settings').click();
  const budget = page.getByRole('region', { name: 'Budget', exact: true });
  await budget.getByLabel('Monthly budget in dollars').fill('50');
  await button('Save budget').click();
  await expect(budget).toContainText('$50.00 left');
  await expect(budget).toContainText('Alert at $40.00');
  await expect(budget).toContainText('model tests');
  await expect(budget).toContainText(/[A-Z][a-z]+ \d{4}, UTC/);
  const defaults = page.getByRole('region', { name: 'Experiment defaults' });
  await defaults.getByLabel('Model', { exact: true }).selectOption({ label: 'deepseek-v4-pro' });
  await button('Save defaults').click();
  await expect(defaults).toContainText('cannot be used');
  await defaults.getByLabel('Harness build').selectOption({ index: 1 });
  await defaults.getByRole('spinbutton', { name: 'Trials per main task' }).fill('7');
  await page
    .getByRole('combobox', { name: 'Starting mode', exact: true })
    .selectOption('human_only');
  await button('Save review settings').click();
  await expect(page.getByText('Review settings saved.')).toBeVisible();
  await button('Save defaults').click();
  await expect(defaults).toContainText('All defaults are current');
  await link('Experiments').click();
  await button('New experiment').click();
  await page.getByLabel('Name', { exact: true }).fill('Project values');
  await button('Create draft').click();
  await expect(page.getByLabel('Baseline', { exact: true })).not.toHaveValue('');
  await page.getByLabel('Baseline', { exact: true }).selectOption({ index: 0 });
  await button('Reset baseline').click();
  await expect(
    page.getByLabel('Baseline', { exact: true }).locator('option:checked'),
  ).not.toHaveText('None chosen');
  const trials = page.getByLabel('Trials per main task');
  await expect(trials).toHaveValue('7');
  await trials.fill('8');
  await button('Changed · Reset to 7').click();
  await expect(trials).toHaveValue('7');
  await expect(page.getByRole('region', { name: 'Cost estimate' })).toContainText(
    '$50.00 left in project budget',
  );
  await page.getByLabel('Cap unit').selectOption('usd');
  await page.getByLabel('Spending cap in dollars').fill('51');
  await expect(button('Save draft')).toBeDisabled();
  await expect(page.getByText(/exceeds the remaining project budget/)).toBeVisible();
  await page.getByLabel('Spending cap in dollars').fill('50');
  await button('Save draft').click();
  await expect(page.getByRole('status')).toHaveText('Saved');
  await link('Settings').click();
  await page.getByLabel('Setup name').fill('Priced setup');
  await button('Save setup').click();
  await expect(page.getByText('Setup saved · Priced setup')).toBeVisible();
  await link('Project settings').click();
  await budget.getByLabel('Monthly budget in dollars').fill('25');
  await button('Save budget').click();
  await expect(budget).toContainText('$25.00 left');
  await link('Experiments').click();
  await button('New experiment').click();
  await page.getByLabel('Saved setup').selectOption({ label: 'Priced setup' });
  await page.getByLabel('Name', { exact: true }).fill('Old cap');
  await button('Create draft').click();
  await expect(page.getByText(/Spending cap: Above the remaining project budget/)).toBeVisible();
  await expect(button('Save draft')).toBeDisabled();
});
