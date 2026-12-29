import { matrixChoices, openMatrix } from '../choose-matrix.js';
import { primaryBuild } from '../adapter-fixtures.js';
import { startExperiment } from '../start-experiment.js';
import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';
import { openExperiments, region, waitForVerdict } from '../results-page.js';
test.setTimeout(300_000);
test.beforeEach(({ page }) => {
  page.setDefaultTimeout(15000);
});
test('an engineer chooses a matrix and reuses its setup for the same ten tasks', async ({
  page,
}) => {
  await openExperiments(page);
  const choices = await matrixChoices(page, 'Matrix');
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
  const dialog = await openMatrix(page, [choices.model], [choices.harness, choices.fewer]);
  await dialog.getByText('Settings to vary').click();
  await expect(dialog.getByText('Extra high', { exact: true })).toBeVisible();
  await dialog.getByLabel('Step budget').fill('30, 41, 60, -1');
  await button('Preview matrix').click();
  await expect(dialog).toContainText('Step budget must be above zero');
  await expect(dialog).toContainText('3 distinct runs · 30 trials · 2 planned comparisons');
  await expect(dialog).toContainText('Estimated cost');
  await expect(dialog).toContainText('3 equivalent');
  await expect(dialog).toContainText('2 incompatible');
  await dialog.getByLabel('Rows', { exact: true }).selectOption({ label: 'Step budget' });
  await dialog.getByLabel('Columns', { exact: true }).selectOption({ label: 'Model config' });
  await dialog.getByLabel('Filter harness config').selectOption({ label: choices.fewer });
  await expect(dialog).toContainText('4 combinations shown');
  await page.emulateMedia({ media: 'print' });
  await expect(dialog.getByText('Harness config = ' + choices.fewer)).toBeVisible();
  await expect(dialog.getByText(/4 combinations omitted/)).toBeVisible();
  await expect(dialog.getByLabel('Filter harness config')).toBeHidden();
  await expect(button('Clear filters')).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await dialog.getByRole('checkbox', { name: 'Select all shown' }).uncheck();
  await expect(dialog).toContainText('3 selected');
  await dialog.getByRole('checkbox', { name: 'Select column ' + choices.model }).check();
  await expect(dialog).toContainText('6 selected');
  await dialog.getByRole('checkbox', { name: 'Select row 60' }).uncheck();
  await expect(dialog).toContainText('5 selected');
  await dialog
    .getByRole('checkbox', { name: /Select cell .*fewer steps v1.*Step budget 30/ })
    .uncheck();
  await expect(dialog).toContainText('4 selected');
  await dialog.getByLabel('Baseline', { exact: true }).selectOption({ index: 1 });
  await dialog.getByLabel('Compare by step budget').check();
  await expect(dialog).toContainText('3 distinct runs · 30 trials · 3 planned comparisons');
  await button('Apply matrix').click();
  const configs = region(page, 'Configs');
  await expect(configs.getByRole('row').nth(1)).toContainText('Step budget 41');
  await expect(configs.getByRole('row').nth(2)).toContainText('Step budget 30');
  await expect(configs.getByRole('row').nth(3)).toContainText('Step budget 60');
  await expect(region(page, 'Planned comparisons')).toContainText('3 comparisons across 3 runs');
  await page.reload();
  await button('Choose combinations').click();
  await button('Preview matrix').click();
  await expect(
    dialog.getByLabel('Baseline', { exact: true }).locator('option:checked'),
  ).toContainText('Step budget 41');
  await expect(dialog.getByLabel('Compare by step budget')).toBeChecked();
  await expect(dialog).toContainText('4 selected');
  await dialog
    .getByRole('checkbox', { name: /Select cell .*Matrix harness v1.*Step budget 60/ })
    .uncheck();
  await expect(dialog).toContainText('2 distinct runs · 20 trials · 1 planned comparison');
  await button('Apply matrix').click();
  await expect(dialog).toBeHidden();
  await expect(configs.getByLabel('Label')).toHaveValue(/Matrix model v1/);
  await tabs.getByRole('link', { name: 'Settings' }).click();
  await page.getByLabel('Setup name').fill('Step budgets');
  await expect(button('Save setup')).toBeDisabled();
  await page.getByLabel('Share matrix settings and overrides').check();
  await button('Save setup').click();
  await expect(page.getByText('Setup saved · Step budgets')).toBeVisible();
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await button('New experiment').click();
  await page.getByLabel('Saved setup').selectOption({ label: 'Step budgets' });
  await page.getByLabel('Name', { exact: true }).fill('Equal outcomes');
  await button('Create draft').click();
  await expect(page.getByLabel('Expected outcome')).toHaveValue('');
  await expect(configs.getByRole('row').nth(1)).toContainText('Step budget 41');
  await expect(configs.getByRole('row').last()).toContainText('Step budget 30');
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
  await expect(region(page, 'Verdict')).toContainText('0 points');
  await expect(page.getByRole('main')).not.toContainText(/inconclusive/i);
  await expect(region(page, 'Follow-up experiment')).toContainText('No gap was observed');
  await page.getByLabel('Gap to detect, points').fill('5');
  await button('Plan follow-up').click();
  await expect(page.getByLabel('Expected outcome')).toHaveValue('More steps have no effect.', {
    timeout: 120000,
  });
  await expect(page.getByLabel('Trials per main task')).toHaveValue('1000');
  await expect(page.getByText(/additional main tasks needed/).first()).toBeVisible();
  await expect(region(page, 'Earlier experiments')).toContainText('0 points');
  await expect(page.getByRole('main')).not.toContainText(/inconclusive/i);
  const followUp = page.url();
  await page.goto(followUp + '/report');
  await expect(region(page, 'Earlier experiments')).toContainText('Equal outcomes');
  await expect(region(page, 'Earlier experiments')).toContainText('0 points');
  await expect(page.getByRole('main')).not.toContainText(/inconclusive/i);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Dashboard' })
    .click();
  const observations = region(page, 'Observed outcomes');
  await expect(observations).toContainText('Observed tie');
  await expect(page.getByRole('main')).not.toContainText(/inconclusive/i);
  await observations.getByRole('link', { name: 'Compare runs' }).click();
  await expect(region(page, 'Run figures')).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText(/inconclusive/i);
  await expect(page.getByRole('row', { name: /Accuracy/ })).toContainText('Observed tie');
  await button('Sign out').click();
  await signIn(page, 'decision maker');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.goto(followUp);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Follow-up');
  await expect(button('Choose combinations')).toHaveCount(0);
  await expect(region(page, 'Configs').getByRole('row').nth(1)).toContainText(
    `${primaryBuild}, gpt-6-luna, memory on`,
  );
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

test('skill combinations, instructions, tools and seed memory remain private and reopen with their pins', async ({
  page,
}) => {
  await openExperiments(page);
  const choices = await matrixChoices(page, 'Skills matrix');
  const project = /\/projects\/[^/]+/.exec(page.url())?.[0];
  if (!project) throw new Error('Missing project');
  const root = '/api' + project;
  const reason = 'Check skill alternatives';
  for (const name of ['matrix-credit', 'matrix-refund']) {
    const answer = await page.request.post(root + '/skills', {
      data: {
        reason,
        files: [
          {
            path: 'SKILL.md',
            content: '---\nname: ' + name + '\ndescription: Check\n---\nVerify receipt.',
          },
        ],
      },
    });
    expect(answer.ok(), await answer.text()).toBe(true);
  }
  const seed = await page.request.post(root + '/seed-memories', {
    data: { reason, name: 'Matrix hours', text: 'Close at six.' },
  });
  expect(seed.ok(), await seed.text()).toBe(true);
  async function library() {
    const models: unknown = await (await page.request.get(root + '/model-config-versions')).json();
    const harnesses: unknown = await (
      await page.request.get(root + '/harness-config-versions')
    ).json();
    return { models, harnesses };
  }
  const before = await library();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('New experiment').click();
  await page.getByLabel('Name', { exact: true }).fill('Skill combinations');
  await button('Create draft').click();
  const dialog = await openMatrix(page, [choices.model], [choices.harness]);
  await dialog.getByText('Settings to vary').click();
  const checkbox = (group: string, name: string) =>
    dialog
      .getByRole('group', { name: group, exact: true })
      .getByRole('checkbox', { name, exact: true });
  await checkbox('Memory mode', 'On, from seed').check();
  await checkbox('Seed memory', 'Matrix hours v1').check();
  await checkbox('Skill mode', 'Off').check();
  await checkbox('Skill mode', 'Selected skills only').check();
  for (let i = 0; i < 4; i++) await button('Add skill combination').click();
  await checkbox('Skill combination 2', 'matrix-credit v1').check();
  await checkbox('Skill combination 3', 'matrix-refund v1').check();
  await checkbox('Skill combination 4', 'matrix-credit v1').check();
  await checkbox('Skill combination 4', 'matrix-refund v1').check();
  await button('Add instructions').click();
  await dialog.getByLabel('Instructions 1').fill('Check receipt');
  await button('Add harness defaults').click();
  await button('Add tool set').click();
  await checkbox('Tool set 2', 'Web search').check();
  await dialog.getByLabel('Max output tokens').fill('500');
  await dialog.getByLabel('Token budget').fill('40000');
  await button('Preview matrix').click();
  await expect(dialog).toContainText('5 distinct runs · 0 trials · 4 planned comparisons');
  await expect(dialog).toContainText('8 selected · 3 equivalent · 8 incompatible');
  await dialog.getByLabel('Rows', { exact: true }).selectOption({ label: 'Skill combination' });
  await dialog.getByLabel('Columns', { exact: true }).selectOption({ label: 'Skill mode' });
  await dialog
    .getByLabel('Filter tools', { exact: true })
    .selectOption({ label: 'Harness defaults' });
  await expect(dialog).toContainText('8 combinations shown');
  await expect(
    dialog.getByRole('rowheader', { name: 'matrix-credit v1 + matrix-refund v1' }),
  ).toBeVisible();
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  const headers = dialog.getByRole('columnheader');
  await headers.first().scrollIntoViewIfNeeded();
  await expect(headers.nth(1)).toBeInViewport({ ratio: 1 });
  await headers.last().scrollIntoViewIfNeeded();
  await expect(headers.last()).toBeInViewport({ ratio: 1 });
  if (viewport) await page.setViewportSize(viewport);
  await dialog.getByText('Individual pairs').click();
  await dialog.getByLabel('Reference', { exact: true }).selectOption({ index: 1 });
  await dialog.getByLabel('Compared run', { exact: true }).selectOption({ index: 2 });
  await button('Add pair').click();
  await expect(dialog).toContainText('5 planned comparisons');
  await button('Apply matrix').click();
  await expect(dialog).toBeHidden();
  await expect(region(page, 'Configs')).toContainText('5 distinct runs');
  await page.reload();
  await button('Choose combinations').click();
  await expect(checkbox('Skill combination 4', 'matrix-refund v1')).toBeChecked();
  await expect(checkbox('Skill combination 4', 'matrix-credit v1')).toBeChecked();
  await expect(dialog.getByLabel('Instructions 1')).toHaveValue('Check receipt');
  await expect(checkbox('Tool set 2', 'Web search')).toBeChecked();
  await expect(checkbox('Seed memory', 'Matrix hours v1')).toBeChecked();
  await button('Preview matrix').click();
  await expect(dialog).toContainText('5 planned comparisons');
  await expect(button('Remove pair')).toBeVisible();
  await button('Cancel').click();
  expect(await library()).toEqual(before);
});

test('large comparison lists page through the saved choices and keep private overrides', async ({
  page,
}) => {
  await openExperiments(page);
  const choices = await matrixChoices(page, 'Many pairs');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('New experiment').click();
  await page.getByLabel('Name', { exact: true }).fill('Many comparisons');
  await button('Create draft').click();
  const dialog = await openMatrix(page, [choices.model], [choices.harness]);
  await dialog.getByText('Settings to vary').click();
  await dialog.getByLabel('Step budget').fill('10,11,12,13,14,15,16,17,18,19,20,21,22,23,24');
  await button('Preview matrix').click();
  await dialog.getByLabel('Compare by step budget').check();
  await expect(dialog).toContainText('15 distinct runs · 0 trials · 105 planned comparisons');
  await button('Apply matrix').click();
  const comparisons = region(page, 'Planned comparisons');
  await expect(comparisons).toContainText('105 comparisons across 15 runs');
  await expect(comparisons).toContainText('1 to 50 of 105');
  await comparisons.getByRole('button', { name: 'Next' }).click();
  await expect(comparisons).toContainText('51 to 100 of 105');
  await comparisons.getByRole('button', { name: 'Next' }).click();
  await expect(comparisons).toContainText('101 to 105 of 105');
  await expect(comparisons.getByRole('button', { name: 'Next' })).toBeDisabled();
  await page.getByLabel('Expected outcome').fill('An extra step may help.');
  await button('Save draft').click();
  await expect(page.getByRole('status')).toHaveText('Saved');
  await page.reload();
  await expect(comparisons).toContainText('105 comparisons across 15 runs');
});
