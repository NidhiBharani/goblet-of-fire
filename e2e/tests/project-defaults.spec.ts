import { expect, test } from '@playwright/test';
import { matrixChoices, openMatrix } from '../choose-matrix.js';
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
  const versions = await matrixChoices(page, 'Default');
  await link('Project settings').click();
  const budget = page.getByRole('region', { name: 'Budget', exact: true });
  await budget.getByLabel('Monthly budget in dollars').fill('50');
  await button('Save budget').click();
  await expect(budget).toContainText('$50.00 left');
  await expect(budget).toContainText('Alert at $40.00');
  await expect(budget).toContainText('model tests');
  await expect(budget).toContainText(/[A-Z][a-z]+ \d{4}, UTC/);
  const defaults = page.getByRole('region', { name: 'Experiment defaults' });
  await expect(defaults.getByLabel('Model config version')).toBeVisible();
  await defaults.getByLabel('Model config version').selectOption({ label: versions.other });
  await button('Save defaults').click();
  await expect(defaults).toContainText(
    'Choose both a model config version and a harness config version',
  );
  await defaults.getByLabel('Harness config version').selectOption({ label: versions.fewer });
  await defaults.getByRole('spinbutton', { name: 'Trials per main task' }).fill('7');
  await page
    .getByRole('combobox', { name: 'Starting mode', exact: true })
    .selectOption('human_only');
  await button('Save review settings').click();
  await expect(page.getByText('Review settings saved.')).toBeVisible();
  await button('Save defaults').click();
  await expect(defaults).toContainText('Experiment defaults saved.');
  await expect(defaults).toContainText('All defaults are current');
  await link('Experiments').click();
  await button('New experiment').click();
  await page.getByLabel('Name', { exact: true }).fill('Project values');
  await button('Create draft').click();
  const configs = page.getByRole('region', { name: 'Configs', exact: true });
  const projectPair = versions.other + ' / ' + versions.fewer;
  await expect(configs).toContainText(projectPair);
  const dialog = await openMatrix(page, [versions.model], [versions.harness]);
  await dialog.getByText('Settings to vary').click();
  await dialog.getByLabel('Step budget', { exact: true }).fill('17');
  await button('Preview matrix').click();
  await button('Apply matrix').click();
  await expect(configs).toContainText('Step budget 17');
  await button('Choose combinations').click();
  await expect(dialog).toContainText('Project baseline');
  await button('Reset to saved settings').click();
  await expect(dialog.getByRole('checkbox', { name: versions.model, exact: true })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: versions.harness, exact: true })).toBeChecked();
  await expect(dialog.getByLabel('Step budget', { exact: true })).toHaveValue('');
  await button('Reset baseline').click();
  await expect(dialog.getByRole('checkbox', { name: versions.other, exact: true })).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: versions.fewer, exact: true })).toBeChecked();
  await button('Preview matrix').click();
  await expect(dialog).toContainText('1 distinct run');
  await button('Apply matrix').click();
  await expect(configs).toContainText(projectPair);
  await expect(configs).not.toContainText('Step budget 17');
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
  await page.getByLabel('Share matrix settings and overrides').check();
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
