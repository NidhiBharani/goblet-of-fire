import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';

test('an engineer changes a setting of one config, sees what differs, and saves it as a new version', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await page.getByLabel('Name').fill('Tuned steps');
  await page.getByRole('button', { name: 'New experiment' }).click();
  const configs = page.getByRole('region', { name: 'Configs' });
  await configs.getByLabel('Baseline').selectOption('House config, version 1');
  await configs.getByRole('button', { name: 'Add config' }).click();
  await configs.getByLabel('Config version').selectOption('Fewer steps, version 1');
  await configs.getByLabel('Label').fill('Tuned');

  // The unsaved plan goes along to the next tab.
  const tabs = page.getByRole('navigation', { name: 'Experiment' });
  await tabs.getByRole('link', { name: 'Settings' }).click();
  const grid = page.getByRole('region', { name: 'Configs under test' });
  const setting = (name: string) => grid.getByLabel(`${name}, Tuned`, { exact: true });
  const changed = grid.getByRole('row', { name: 'Changed from baseline' }).getByRole('cell').last();
  await expect(setting('Step budget')).toHaveValue('20');
  await expect(changed).toHaveText('Step budget');
  // Only what exists is offered: the platform of these tests has two of each.
  await expect(setting('Harness').locator('option')).toHaveText([/\d$/, /-second$/]);
  await expect(setting('Model').locator('option')).toHaveText(['deepseek-v4-pro', 'qwen4-max']);

  await setting('Step budget').fill('30');
  await expect(changed).toContainText('Matches the baseline');
  await setting('Temperature').fill('0.05');
  await expect(changed).toHaveText('Temperature');
  await setting('Thinking effort').selectOption('low');
  await expect(changed).toContainText('Temperature, thinking effort');
  await expect(changed).toContainText('The cause cannot be isolated');
  await setting('Thinking effort').selectOption('Model default');
  await expect(changed).toHaveText('Temperature');
  await expect(page.getByRole('status')).toHaveText('Unsaved changes');

  // A new version needs its reason.
  const save = page.getByRole('button', { name: 'Save draft' });
  await save.click();
  await expect(setting('Reason')).toBeFocused();
  await setting('Reason').fill('To see what temperature does');
  await save.click();
  await expect(page.getByRole('status')).toHaveText('Saved');
  await expect(grid.getByRole('columnheader').last()).toContainText('Fewer steps, version 2');
  await expect(changed).toHaveText('Temperature');

  await tabs.getByRole('link', { name: 'Plan' }).click();
  await page.reload();
  await expect(configs.getByLabel('Config version').locator('option:checked')).toHaveText(
    'Fewer steps, version 2',
  );
  await expect(configs.getByLabel('Baseline').locator('option:checked')).toHaveText(
    'House config, version 1',
  );
  await expect(configs.getByRole('row').last().getByRole('cell').nth(1)).toHaveText('Temperature');
});
