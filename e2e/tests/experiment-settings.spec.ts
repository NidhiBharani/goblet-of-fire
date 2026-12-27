import { expect, test, type Page } from '@playwright/test';
import { signIn } from '../sign-in.js';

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
