import { expect, test, type Page } from '@playwright/test';
import { expectExperimentScreen } from '../experiment-screen.js';
import { signIn } from '../sign-in.js';

test('an engineer changes a setting of one config, sees what differs, and saves it as a new version', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await page.getByRole('button', { name: 'New experiment' }).click();
  await page.getByLabel('Name').fill('Tuned steps');
  await page.getByRole('button', { name: 'Create draft' }).click();
  const configs = page.getByRole('region', { name: 'Configs' });
  await configs.getByLabel('Baseline').selectOption('House config v1');
  await configs.getByRole('button', { name: 'Add config' }).click();
  await configs.getByLabel('Config version').selectOption('Fewer steps v1');
  await configs.getByLabel('Label').fill('Tuned');

  // The unsaved plan goes along to the next tab.
  const tabs = page.getByRole('navigation', { name: 'Experiment' });
  await tabs.getByRole('link', { name: 'Settings' }).click();
  const inspection = page.getByRole('region', { name: 'Inspection' });
  for (const [name, choice] of [
    ['Trace detail', 'Without tool output'],
    ['Retained files', 'None'],
    ['AI failure suggestions', 'On'],
  ] as const)
    await inspection
      .getByRole('group', { name, exact: true })
      .getByRole('button', { name: choice })
      .click();
  await expect(inspection.getByText(/This experiment/)).toHaveCount(3);
  for (let i = 0; i < 3; i++)
    await inspection.getByRole('button', { name: 'Reset' }).first().click();
  await expect(inspection.getByText(/Platform default/)).toHaveCount(3);
  const grid = page.getByRole('region', { name: 'Configs under test' });
  const setting = (name: string) => grid.getByLabel(`${name}, Tuned`, { exact: true });
  const changed = grid.getByRole('row', { name: 'Changed from baseline' }).getByRole('cell').last();
  await expect(setting('Step budget')).toHaveValue('20');
  await expect(changed).toHaveText('Step budget');
  for (const name of ['Memory', 'Skills', 'Behaviour profile', 'Tools'])
    await expect(grid.getByRole('rowheader', { name, exact: true })).toBeVisible();
  await expect(setting('Model').locator('option')).toHaveText(['deepseek-v4-pro', 'qwen4-max']);
  await setting('Step budget').fill('30');
  await expect(changed).toContainText('Matches the baseline');
  await setting('Thinking effort').selectOption('low');
  await expect(setting('Temperature')).toBeDisabled();
  await expect(changed).toHaveText('Thinking effort');
  await setting('Thinking effort').selectOption('none');
  await setting('Temperature').fill('0.05');
  await expect(changed).toContainText('Temperature, thinking effort');
  await expect(changed).toContainText('The cause cannot be isolated');
  await expect(page.getByRole('status')).toHaveText('Unsaved changes');

  // On a phone the names of the settings give way, and two configs fit side by side.
  const { width, height } = page.viewportSize() ?? { width: 1280, height: 720 };
  await page.setViewportSize({ width: 390, height: 844 });
  const box = await setting('Model').boundingBox();
  expect((box?.x ?? 390) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width, height });

  // A new version needs its reason.
  const save = page.getByRole('button', { name: 'Save draft' });
  await save.click();
  await expect(setting('Reason')).toBeFocused();
  // Temperature on this model only takes effect with thinking off.
  await setting('Thinking effort').selectOption('none');
  await setting('Reason').fill('To see what temperature does with thinking off');
  await save.click();
  await expect(page.getByRole('status')).toHaveText('Saved');
  await expect(grid.getByRole('columnheader').last()).toContainText('Fewer steps v2');
  await expect(changed).toContainText('Temperature, thinking effort');

  await tabs.getByRole('link', { name: 'Plan' }).click();
  await expect(page).toHaveURL(/\/experiments\/[a-f0-9-]+$/);
  await page.reload();
  await expect(configs.getByLabel('Config version').locator('option:checked')).toHaveText(
    'Fewer steps v2',
  );
  await expect(configs.getByLabel('Baseline').locator('option:checked')).toHaveText(
    'House config v1',
  );
  await expect(configs.getByRole('row').last().getByRole('cell').nth(1)).toContainText(
    'Temperature, thinking effort',
  );

  // The selected model becomes unavailable while the engineer is editing the plan.
  await tabs.getByRole('link', { name: 'Settings' }).click();
  await setting('Model').selectOption({ label: 'qwen4-max' });
  await page.route('**/api/model-entries', async (route) => {
    const response = await route.fetch();
    const entries: unknown = await response.json();
    if (!Array.isArray(entries)) throw new Error('Expected model entries');
    const json = entries.map((entry: unknown) =>
      entry && typeof entry === 'object' && 'name' in entry && entry.name === 'qwen4-max'
        ? { ...entry, state: 'retired' }
        : entry,
    );
    await route.fulfill({ response, json });
  });
  await tabs.getByRole('link', { name: 'Plan' }).click();
  await expect(page).toHaveURL(/\/experiments\/[a-f0-9-]+$/);
  await expect(configs.getByRole('row').last()).toContainText('qwen4-max');
  await tabs.getByRole('link', { name: 'Settings' }).click();
  const selected = setting('Model').locator('option:checked');
  await expect(selected).toHaveText('qwen4-max (retired)');
  await expect(selected).toBeDisabled();
  await expect(grid.getByLabel('Model, Baseline').locator('option')).toHaveText([
    'deepseek-v4-pro',
  ]);
  await setting('Model').selectOption({ label: 'deepseek-v4-pro' });
  await expect(setting('Model').locator('option')).toHaveText(['deepseek-v4-pro']);
});

const region = (page: Page, name: string) => page.getByRole('region', { name });
const tab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Experiment' }).getByRole('link', { name });
/** One setting, with its source, its control and its reset. */
const setting = (page: Page, name: string) => page.getByRole('group', { name, exact: true });

test('an engineer tunes one experiment, sees each source, and resets', async ({ page }) => {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Experiments' }).click();
  await page.getByRole('button', { name: 'New experiment' }).click();
  await page.getByLabel('Name').fill('Tuned');
  await page.getByRole('button', { name: 'Create draft' }).click();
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
    '3 points, was none',
    '10%, was 5%',
    'Grader, was agent',
  ]);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved');

  await tab(page, 'Settings').click();
  await expect(page).toHaveURL(/\/settings$/);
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
  await page.getByRole('button', { name: 'New experiment' }).click();
  await page.getByLabel('Name').fill('Fewer tasks');
  await page.getByRole('button', { name: 'Create draft' }).click();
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

test('execution settings stay inside the limits, and a lowered limit marks the draft', async ({
  page,
}) => {
  const limitsCard = region(page, 'Experiment limits');
  const setLimits = async (minutes: string, addresses: string) => {
    await page.getByRole('link', { name: 'Project settings' }).click();
    await limitsCard.getByLabel('Minutes per trial').fill(minutes);
    await limitsCard.getByLabel('Outside addresses').fill(addresses);
    await limitsCard.getByRole('button', { name: 'Save limits' }).click();
    await expect(limitsCard.getByRole('status')).toContainText('Saved as version');
  };
  await signIn(page, 'admin');
  await setLimits('29', 'allowed.example');
  await expectExperimentScreen(page, 'Project settings');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Experiments' }).click();
  await page.getByRole('button', { name: 'New experiment' }).click();
  await page.getByLabel('Name').fill('Long trials');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await tab(page, 'Settings').click();

  const time = setting(page, 'Time limit, minutes');
  await expect(time).toContainText('Platform default');
  await expectExperimentScreen(page, 'Long trials', 'Draft');
  await expect(time).toContainText('At most 29, set by Mara');
  await time.getByRole('spinbutton').fill('31');
  await expect(time).toContainText('Minutes per trial: 31 asked for, at most 29, set by Mara');
  const save = page.getByRole('button', { name: 'Save draft' });
  await save.click();
  await expect(page.getByRole('alert')).toContainText('31 asked for, at most 29, set by Mara');
  await time.getByRole('spinbutton').fill('25');
  await expect(time).not.toContainText('Over the limit');
  const addresses = setting(page, 'Outside addresses');
  await addresses.getByLabel('allowed.example').check();
  await save.click();
  await expect(page.getByRole('status')).toHaveText('Saved');
  await expect(time).toContainText('This experiment. Default: 10 minutes');
  await addresses.getByRole('button', { name: 'Reset' }).click();
  await expect(addresses.getByLabel('allowed.example')).not.toBeChecked();
  await save.click();
  await expect(page.getByRole('status')).toHaveText('Saved');

  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, 'admin');
  await setLimits('20', '');
  await page.getByRole('link', { name: 'Experiments' }).click();
  const row = page.getByRole('row').filter({ hasText: 'Long trials' });
  await expect(row).toContainText('Over a limit');
  const reason = 'Minutes per trial: 25 asked for, at most 20, set by Mara';
  await expect(row).toContainText(reason);
  await row.getByRole('link').click();
  await expect(region(page, 'Readiness checks')).toContainText(reason);

  await tab(page, 'Settings').click();
  await time.getByRole('button', { name: 'Reset' }).click();
  await expect(time).not.toContainText('Over the limit');
  await save.click();
  await expect(page.getByRole('status')).toHaveText('Saved');
  await page.getByRole('link', { name: 'Experiments' }).first().click();
  await expect(row).not.toContainText('Over a limit');
  await setLimits('30', '');
});

test('configs that cannot be read are named under the tabs, and a new try brings the settings', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await page.getByRole('button', { name: 'New experiment' }).click();
  await page.getByLabel('Name').fill('Configs away');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('region', { name: 'Configs' })).toBeVisible();

  await page.route('**/api/projects/*/config-versions', (route) => route.fulfill({ status: 503 }));
  const tabs = page.getByRole('navigation', { name: 'Experiment' });
  await tabs.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.reload();
  const note = page.getByRole('alert');
  await expect(note).toContainText('Configs could not be loaded.');
  await expect(page.getByRole('heading', { level: 1, name: 'Configs away' })).toBeVisible();
  const [below, above] = await Promise.all([note.boundingBox(), tabs.boundingBox()]);
  expect(below?.y).toBeGreaterThan(above?.y ?? Infinity);
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();

  await page.unroute('**/api/projects/*/config-versions');
  await note.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('region', { name: 'Configs under test' })).toBeVisible();
  await expect(note).toBeHidden();
});
