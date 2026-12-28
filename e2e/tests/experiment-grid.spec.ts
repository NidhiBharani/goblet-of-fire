import { primaryBuild } from '../adapter-fixtures.js';
import { startExperiment } from '../start-experiment.js';
import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';
import { openExperiments, region, waitForVerdict } from '../results-page.js';
test.setTimeout(300_000);
test('an engineer previews a grid and reuses its setup for the same ten tasks', async ({
  page,
}) => {
  await openExperiments(page);
  const { address } = await startExperiment(page, 'Grid experiment', {
    draft: true,
    main: Array.from(
      { length: 10 },
      (_, i) => 'Recall ' + String(i + 1).padStart(2, '0') + ', second model only',
    ),
    trialsPerTask: { main: 1, other: 1 },
  });
  await page.goto(address);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const tabs = page.getByRole('navigation', { name: 'Experiment' });
  await button('Build from grid').click();
  const dialog = page.getByRole('dialog', { name: 'Build from grid' });
  await expect(dialog.getByText('Extra high', { exact: true })).toBeVisible();
  await expect(dialog.getByLabel('deepseek-v4-pro')).toBeChecked();
  await dialog.getByLabel('Step budget').fill('30, 41, -1');
  await expect(dialog).toContainText('Step budget must be above zero');
  await expect(button('Preview grid')).toBeDisabled();
  await dialog.getByLabel('Step budget').fill('30, 41');
  await button('Preview grid').click();
  await expect(dialog).toContainText('20 trials including baseline');
  await expect(dialog).toContainText('Estimated cost');
  await expect(dialog).toContainText('Equal to the baseline');
  await expect(region(page, 'Configs').getByLabel('Label')).toHaveValue('Qwen');
  await button('Apply grid').click();
  await expect(region(page, 'Configs').getByLabel('Label')).toHaveValue('1. deepseek-v4-pro');
  await tabs.getByRole('link', { name: 'Settings' }).click();
  await page.getByLabel('Setup name').fill('Step budgets');
  await button('Save setup').click();
  await expect(page.getByText('Setup saved · Step budgets')).toBeVisible();
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await button('New experiment').click();
  await page.getByLabel('Saved setup').selectOption({ label: 'Step budgets' });
  await page.getByLabel('Name', { exact: true }).fill('Equal outcomes');
  await button('Create draft').click();
  await expect(page.getByLabel('Expected outcome')).toHaveValue('');
  await expect(region(page, 'Configs').getByLabel('Label')).toHaveValue('1. deepseek-v4-pro');
  await page.getByLabel('Expected outcome').fill('More steps have no effect.');
  await button('Save draft').click();
  await button('Lock plan and run').click();
  await expect(region(page, 'Progress')).toContainText('of 10');
  await expect(page.getByRole('main').getByText('Completed', { exact: true }).first()).toBeVisible({
    timeout: 240000,
  });
  await tabs.getByRole('link', { name: 'Results' }).click();
  // A reload before the page has changed would load the Run tab again.
  await expect(page).toHaveURL(/\/results$/);
  await waitForVerdict(page);
  await expect(region(page, 'Verdict')).toContainText('Inconclusive');
  await expect(region(page, 'Follow-up experiment')).toContainText('No gap was observed');
  await page.getByLabel('Gap to detect, points').fill('5');
  await button('Plan follow-up').click();
  await expect(page.getByLabel('Expected outcome')).toHaveValue('More steps have no effect.', {
    timeout: 120000,
  });
  await expect(page.getByLabel('Trials per main task')).toHaveValue('1000');
  await expect(page.getByText(/additional main tasks needed/).first()).toBeVisible();
  await expect(region(page, 'Earlier experiments')).toContainText('Inconclusive');
  const followUp = page.url();
  await page.goto(followUp + '/report');
  await expect(region(page, 'Earlier experiments')).toContainText('Equal outcomes');
  await expect(region(page, 'Earlier experiments')).toContainText('Inconclusive');
  await button('Sign out').click();
  await signIn(page, 'decision maker');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.goto(followUp);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Follow-up');
  await expect(button('Build from grid')).toHaveCount(0);
  await expect(
    region(page, 'Configs').getByRole('row', { name: 'Baseline House config v1' }),
  ).toContainText(`${primaryBuild}, deepseek-v4-pro, memory on`);
  await expect(region(page, 'Configs').getByRole('row').last()).toContainText('Step budget');
  await tabs.getByRole('link', { name: 'Settings' }).click();
  await expect(
    region(page, 'Configs under test').getByRole('row', { name: 'Step budget' }).first(),
  ).toContainText('30');
  await expect(region(page, 'Analysis')).toContainText('Minimum difference');
  await expect(region(page, 'Execution')).toContainText('Retries after platform faults');
  await expect(region(page, 'Execution')).toContainText('Spending cap');
  await expect(button('Save setup')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Project settings' })).toHaveCount(0);
});
