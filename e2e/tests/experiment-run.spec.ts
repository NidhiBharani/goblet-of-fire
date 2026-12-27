import { expect, test } from '@playwright/test';
import { compose } from '../compose.js';
import { signIn } from '../sign-in.js';

/** Four real trials. */
test.setTimeout(180_000);

test('an engineer locks a plan and runs it, and its Run tab counts the trials', async ({
  page,
}) => {
  const navigation = page.getByRole('navigation', { name: 'Main' });
  const region = (name: string) => page.getByRole('region', { name });
  const badge = (state: string) => page.getByRole('main').getByText(state, { exact: true }).first();

  await signIn(page, 'engineer');
  await navigation.getByText('Experiments').click();
  await page.getByLabel('Name').fill('Second model');
  await page.getByRole('button', { name: 'New experiment' }).click();
  const start = page.getByRole('button', { name: 'Lock plan and run' });
  await expect(start).toBeDisabled();

  const configs = region('Configs');
  await configs.getByLabel('Baseline').selectOption('House config, version 1');
  await configs.getByRole('button', { name: 'Add config' }).click();
  await configs.getByLabel('Config version').selectOption('Second model, version 1');
  await configs.getByLabel('Label').fill('Second model');
  await page.getByLabel('Expected outcome').fill('The second model remembers more.');
  await region('Agents').getByLabel('Shop assistant').check();
  const tasks = region('Tasks');
  await tasks.getByRole('checkbox', { name: 'Use all shown', exact: true }).uncheck();
  const task = 'Recall 01, second model only';
  await tasks.getByRole('checkbox', { name: `Use ${task}`, exact: true }).check();
  await tasks.getByRole('checkbox', { name: `Main ${task}`, exact: true }).check();
  await tasks.getByLabel('Trials per main task').fill('2');
  // Ready, but what would be locked is what is saved.
  await expect(start).toBeDisabled();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved');

  // 2 configs x 1 task x 2 trials, and nothing takes them yet.
  compose('pause', 'orchestrator');
  const count = (name: string) =>
    region('Trials')
      .getByRole('definition')
      .nth(['Finished', 'Running', 'Waiting', 'Not scored'].indexOf(name));
  try {
    await start.click();
    await expect(page).toHaveURL(/\/run$/);
    await expect(badge('Running')).toBeVisible();
    await expect(page.getByText(/^Plan locked \d+ \w+ \d{4}, \d\d:\d\d$/)).toBeVisible();
    await expect(region('Trials').getByRole('term')).toHaveText([
      'Finished',
      'Running',
      'Waiting',
      'Not scored',
    ]);
    await expect(count('Waiting')).toHaveText('4');
    await expect(count('Finished')).toHaveText('0');
    await expect(page.getByText('Pass rates are hidden until all trials finish.')).toBeVisible();

    // The plan is read, and nothing changes it.
    const tabs = page.getByRole('navigation', { name: 'Experiment' });
    await tabs.getByRole('link', { name: 'Plan' }).click();
    await expect(page.getByText(/^Plan locked /)).toBeVisible();
    await expect(page.getByLabel('Expected outcome')).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Save draft' })).toBeHidden();
    await expect(start).toBeHidden();

    await navigation.getByText('Experiments').click();
    const row = page.getByRole('row').filter({ hasText: 'Second model' });
    await expect(row.getByRole('cell')).toHaveText(['Running', 'Engineer', 'Duplicate']);
    await row.getByRole('link', { name: 'Second model' }).click();
    await expect(page).toHaveURL(/\/run$/);
  } finally {
    compose('unpause', 'orchestrator');
  }

  await expect(async () => {
    await page.reload();
    await expect(badge('Completed')).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 120_000 });
  await expect(count('Finished')).toHaveText('4');
  await expect(count('Waiting')).toHaveText('0');
  await expect(page.getByText('Pass rates are hidden')).toBeHidden();
  await navigation.getByText('Experiments').click();
  const row = page.getByRole('row').filter({ hasText: 'Second model' });
  await expect(row.getByRole('cell')).toHaveText(['Completed', 'Engineer', 'Duplicate']);
});
