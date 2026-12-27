import { expect, test, type Page } from '@playwright/test';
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
  // Temperature on this model only takes effect with thinking off.
  await setting('Thinking effort').selectOption('none');
  await setting('Reason').fill('To see what temperature does with thinking off');
  await save.click();
  await expect(page.getByRole('status')).toHaveText('Saved');
  await expect(grid.getByRole('columnheader').last()).toContainText('Fewer steps, version 2');
  await expect(changed).toContainText('Temperature, thinking effort');

  await tabs.getByRole('link', { name: 'Plan' }).click();
  await page.reload();
  await expect(configs.getByLabel('Config version').locator('option:checked')).toHaveText(
    'Fewer steps, version 2',
  );
  await expect(configs.getByLabel('Baseline').locator('option:checked')).toHaveText(
    'House config, version 1',
  );
  await expect(configs.getByRole('row').last().getByRole('cell').nth(1)).toContainText(
    'Temperature, thinking effort',
  );
});

const region = (page: Page, name: string) => page.getByRole('region', { name });
const tab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Experiment' }).getByRole('link', { name });
/** One setting, with its source, its control and its reset. */
const setting = (page: Page, name: string) => page.getByRole('group', { name, exact: true });

test('an engineer tunes one experiment, sees each source, and resets', async ({ page }) => {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Experiments' }).click();
  await page.getByLabel('Name').fill('Tuned');
  await page.getByRole('button', { name: 'New experiment' }).click();
  await region(page, 'Agents').getByLabel('Platform tester').check();
  await region(page, 'Tasks').getByLabel('Trials per main task').fill('8');
  await expect(region(page, 'Overrides')).toContainText('8, was 5');

  // What is changed on one tab is on the other before it is saved.
  await tab(page, 'Settings').click();
  await expect(tab(page, 'Settings')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('status')).toHaveText('Unsaved changes');
  const main = setting(page, 'Trials per main task');
  await expect(main.getByRole('spinbutton')).toHaveValue('8');
  await expect(main).toContainText('This experiment. Default: 5');
  const level = setting(page, 'Confidence level');
  await expect(level).toContainText('Platform default');
  await expect(level.getByRole('button', { name: 'Reset' })).toBeHidden();

  await level.getByRole('button', { name: '90%' }).click();
  await expect(level.getByRole('button', { name: '90%' })).toHaveAttribute('aria-pressed', 'true');
  await setting(page, 'Minimum difference, points').getByRole('spinbutton').fill('3');
  await setting(page, 'Maximum unscored trials, %').getByRole('spinbutton').fill('10');
  await setting(page, 'Group results by').getByRole('button', { name: 'Grader' }).click();
  await expect(region(page, 'Limitations').getByRole('listitem')).toHaveText([
    /confidence level is 90%/,
    /Up to 10% of the trials/,
  ]);

  await tab(page, 'Plan').click();
  await expect(region(page, 'Overrides').getByRole('definition')).toHaveText([
    '8, was 5',
    '90%, was 95%',
    '3 points, was None',
    '10%, was 5%',
    'Grader, was Agent',
  ]);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved');

  await tab(page, 'Settings').click();
  await page.reload();
  await expect(level.getByRole('button', { name: '90%' })).toHaveAttribute('aria-pressed', 'true');

  // One at a time, and then all at once.
  await level.getByRole('button', { name: 'Reset' }).click();
  await expect(level.getByRole('button', { name: '95%' })).toHaveAttribute('aria-pressed', 'true');
  await expect(level).toContainText('Platform default');
  await expect(main.getByRole('spinbutton')).toHaveValue('8');
  await page.getByRole('button', { name: 'Reset all' }).click();
  await expect(main.getByRole('spinbutton')).toHaveValue('5');
  await expect(page.getByRole('button', { name: 'Reset', exact: true })).toHaveCount(0);
  await expect(region(page, 'Limitations')).toBeHidden();

  // A value outside its options is not saved.
  await setting(page, 'Maximum unscored trials, %').getByRole('spinbutton').fill('101');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toHaveText('Unsaved changes');
  await tab(page, 'Plan').click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('alert')).toContainText(
    'The maximum of unscored trials is from 0 to 100%',
  );
});

test('the tasks used are chosen by what they measure, and reset to all of them', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Experiments' }).click();
  await page.getByLabel('Name').fill('Fewer tasks');
  await page.getByRole('button', { name: 'New experiment' }).click();
  await tab(page, 'Settings').click();
  const tasks = setting(page, 'Tasks used');
  await expect(tasks).toContainText('No agent chosen');

  await tab(page, 'Plan').click();
  await region(page, 'Agents').getByLabel('Platform tester').check();
  const used = region(page, 'Tasks').getByRole('checkbox', { name: 'Use Wrong answer' });
  await used.uncheck();
  await tab(page, 'Settings').click();
  await expect(tasks).toContainText('This experiment. Default: All');
  await expect(tasks.locator('[aria-pressed=true]')).toHaveCount(0);

  await tasks.getByRole('button', { name: 'Reset' }).click();
  await expect(tasks.getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true');
  await tab(page, 'Plan').click();
  await expect(used).toBeChecked();
});
