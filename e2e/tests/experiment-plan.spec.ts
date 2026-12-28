import { expect, test, type Page } from '@playwright/test';
import { chooseMatrix, matrixChoices } from '../choose-matrix.js';
import { signIn } from '../sign-in.js';

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
const region = (page: Page, name: string) => page.getByRole('region', { name });

test('an engineer makes a draft, plans it, and finds it as saved after a reload', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await expect(heading(page, 'Experiments')).toBeVisible();

  const choices = await matrixChoices(page, 'Plan');
  await page.getByRole('button', { name: 'New experiment' }).click();
  await page.getByLabel('Name').fill('Step budget plan');
  await page.getByRole('button', { name: 'Create draft' }).click();

  await expect(heading(page, 'Step budget plan')).toBeVisible();
  const tabs = page.getByRole('navigation', { name: 'Experiment' });
  await expect(tabs.getByRole('link', { name: 'Plan' })).toHaveAttribute('aria-current', 'page');
  await tabs.getByRole('link', { name: 'Plan' }).press('ArrowRight');
  await expect(tabs.getByRole('link', { name: 'Settings' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.getByRole('link', { name: 'Plan' })).toBeFocused();
  await expect(region(page, 'Overrides')).toContainText('Every setting has its default');
  await expect(tabs.locator('[aria-disabled]')).toHaveText([
    'Run',
    'Results',
    'Failures',
    'Validity',
    'Report',
  ]);
  const readiness = region(page, 'Readiness checks').getByRole('listitem');
  const missing = readiness.filter({ hasText: /^\s*(No|Set|Enter) / });
  await expect(missing).toHaveText([
    /No hypothesis/,
    /No baseline/,
    /No config to compare with the baseline/,
    /No task/,
    /No main task/,
    /Set a spending cap/,
  ]);
  await expect(page.getByText('Not ready: 6 open readiness checks on Plan.')).toBeVisible();
  await expect(page.getByText('Only its owner,')).toBeHidden();

  const configs = region(page, 'Configs');
  await chooseMatrix(page, [choices.model], [choices.harness, choices.fewer]);
  await expect(configs.getByLabel('Label')).toHaveValue(/Plan fewer steps v1/);
  await configs.getByLabel('Label').fill('20 steps');
  await expect(configs.getByRole('row').last().getByRole('cell').nth(1)).toHaveText('Step budget');

  await page.getByLabel('Expected outcome').fill('Twenty steps are enough.');

  await expect(region(page, 'Agents')).toHaveCount(0);
  const publication = page.getByLabel('Task set version', { exact: true });
  await expect(publication.locator('option:checked')).toHaveText(/Project tasks v\d+/);
  const selected = await publication.inputValue();
  const tasks = region(page, 'Tasks');
  const used = (name: string) => tasks.getByRole('checkbox', { name: `Use ${name}`, exact: true });
  const main = (name: string) => tasks.getByRole('checkbox', { name: `Main ${name}`, exact: true });
  await used('Order total').check();
  await used('Wrong answer').check();
  await expect(used('Order total')).toBeChecked();
  await expect(used('Wrong answer')).toBeChecked();
  // By tag: only the tasks with it are shown, and one tick is for all of them.
  await tasks.getByLabel('Tag', { exact: true }).selectOption('Platform tests');
  await expect(used('Order total')).toBeHidden();
  await used('all shown').check();
  await expect(used('Overspend')).toBeChecked();
  await used('all shown').uncheck();
  await expect(used('Overspend')).not.toBeChecked();
  await tasks.getByLabel('Tag', { exact: true }).selectOption('All');
  await expect(used('Order total')).toBeChecked();
  await expect(used('Wrong answer')).not.toBeChecked();
  // By hand.
  await used('Wrong answer').check();
  await main('Order total').check();
  await tasks.getByLabel('Trials per main task').fill('4');
  const estimate = region(page, 'Cost estimate');
  await expect(estimate).toContainText('Cost unknown');
  await expect(estimate).toContainText('9 trials ×');
  await estimate.getByLabel('Cap unit').selectOption('usd');
  await estimate.getByLabel('Spending cap in dollars').fill('15');
  await estimate.getByLabel('Input').fill('2');
  await expect(region(page, 'Readiness checks')).toContainText('or accept a cap in tokens');
  await estimate.getByLabel('Output').fill('5');
  await expect(estimate).not.toContainText('Cost unknown');
  await expect(estimate).toContainText('of $15.00 cap');
  await expect(estimate).toContainText('× $5.00) per million =');
  await expect(estimate).toContainText('÷ 4 concurrent trials =');
  await estimate.getByLabel('Cap unit').selectOption('tokens');
  await expect(region(page, 'Readiness checks')).toContainText('Set a spending cap');
  await page.getByLabel('Spending cap in tokens').fill('1000000');
  await tasks.getByLabel('Trials per other task').fill('3');

  await expect(estimate).toContainText('7 trials ×');
  // 2 configs x (1 main task x 4 trials + 1 other task x 3 trials) = 14.
  await expect(tasks).toContainText('= 14 trials');
  await expect(missing).toHaveCount(0);
  await expect(readiness.filter({ hasText: 'Warning' })).toHaveText([
    /There will be no verdict with fewer than 10/,
  ]);

  await expect(page.getByRole('status')).toHaveText('Unsaved changes');
  await expect(region(page, 'Readiness checks')).toContainText('Save the draft to check its task');
  // The unsaved plan outlives its page.
  await page.getByRole('link', { name: 'Experiments' }).first().click();
  await expect(heading(page, 'Experiments')).toBeVisible();
  await page.getByRole('link', { name: 'Step budget plan' }).click();
  await expect(page.getByRole('status')).toHaveText('Unsaved changes');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved');

  await page.reload();
  // What only the API knows of the saved plan.
  await expect(readiness.filter({ hasText: '2 tasks set to no review' })).toBeVisible();
  await expect(configs.getByRole('row').nth(1)).toContainText('Plan model v1 / Plan harness v1');
  await expect(configs.getByRole('row').last()).toContainText(choices.fewer);
  await expect(configs.getByLabel('Label')).toHaveValue('20 steps');
  await expect(estimate.getByLabel('Input')).toHaveValue('2');
  await expect(estimate.getByLabel('Output')).toHaveValue('5');
  await expect(page.getByLabel('Expected outcome')).toHaveValue('Twenty steps are enough.');
  await expect(publication).toHaveValue(selected);
  await expect(used('Order total')).toBeChecked();
  await expect(main('Order total')).toBeChecked();
  await expect(used('Wrong answer')).toBeChecked();
  await expect(main('Wrong answer')).not.toBeChecked();
  await expect(used('Overspend')).not.toBeChecked();
  await expect(tasks).toContainText('= 14 trials');

  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  const row = page
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name: 'Step budget plan', exact: true }) });
  await expect(row.getByRole('cell')).toHaveText([
    // What the plan changes, worked out from its configs.
    'Step budget',
    'Draft',
    '—',
    /Engineer$/,
    '$0.00',
    '—',
    'Duplicate',
  ]);
  await page.getByLabel('Search').fill('STEP BUDGET PLAN');
  await page.getByLabel('Owner').selectOption({ label: 'Engineer' });
  await page.getByLabel('Status').selectOption('draft');
  await expect(row).toBeVisible();
  await page.getByLabel('Status').selectOption('completed');
  await expect(page.getByText('No matching experiments')).toBeVisible();
  // The list filters immediately, before the router finishes saving the selection.
  await expect(page).toHaveURL((url) => url.searchParams.get('status') === 'completed');
  await page.reload();
  await expect(page.getByLabel('Status')).toHaveValue('completed');
  await expect(page.getByLabel('Search')).toHaveValue('STEP BUDGET PLAN');
  await expect(page.getByLabel('Owner').locator('option:checked')).toHaveText('Engineer');
  await expect(page.getByText(/^0 of \d+ experiments?$/)).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByLabel('Search')).toHaveValue('');
  await expect(page.getByLabel('Owner')).toHaveValue('');
  await expect(page.getByLabel('Status')).toHaveValue('');
  await expect(row).toBeVisible();
});

test("an engineer reads another person's draft and cannot change it", async ({ page }) => {
  await signIn(page, 'admin');
  await expect(heading(page, 'Setup')).toBeVisible();
  await page.getByRole('link', { name: 'Experiments' }).click();
  await page.getByRole('button', { name: 'New experiment' }).click();
  await page.getByLabel('Name').fill('Of the admin');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(heading(page, 'Sign in')).toBeVisible();

  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Experiments' }).click();
  await page.getByRole('link', { name: 'Of the admin' }).click();

  await expect(heading(page, 'Of the admin')).toBeVisible();
  await expect(page.getByText('Only its owner, Mara, or an admin can change it.')).toBeVisible();
  await expect(page.getByLabel('Expected outcome')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeHidden();
});

test('an experiment runner without library editing or catalogue access can plan and copy their own matrix', async ({
  browser,
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error('Missing test URL');
  const admin = await browser.newPage({ baseURL });
  await signIn(admin, 'admin');
  await admin.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await expect(heading(admin, 'Experiments')).toBeVisible();
  const choices = await matrixChoices(admin, 'Runner');
  const project = /\/projects\/[^/]+/.exec(admin.url())?.[0];
  const accounts: unknown = await (await admin.request.get('/api/accounts')).json();
  if (!project || !Array.isArray(accounts)) throw new Error('Missing project or accounts');
  const runner: unknown = accounts.find(
    (a: { email: string }) => a.email === 'second-engineer@test.example',
  );
  if (!runner || typeof runner !== 'object' || !('id' in runner) || typeof runner.id !== 'string')
    throw new Error('Missing runner');
  const role: unknown = await (
    await admin.request.post('/api/roles', {
      data: {
        name: 'Matrix runner',
        grants: {
          'experiment.run': 'yes',
          'experiment.view': 'yes',
          'config.view': 'yes',
          'task.view': 'yes',
        },
      },
    })
  ).json();
  if (!role || typeof role !== 'object' || !('id' in role) || typeof role.id !== 'string')
    throw new Error('Missing role');
  const membership = '/api' + project + '/people/' + runner.id;
  const assign = async (id: string) => {
    expect((await admin.request.put(membership, { data: { roles: [id] } })).ok()).toBe(true);
  };
  try {
    await assign(role.id);
    await signIn(page, 'second engineer');
    await page.goto(project + '/experiments');
    await page.getByRole('button', { name: 'New experiment' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Limited runner');
    await page.getByRole('button', { name: 'Create draft' }).click();
    await chooseMatrix(page, [choices.model], [choices.harness, choices.fewer]);
    await page.getByLabel('Expected outcome').fill('Fewer steps have no effect.');
    await page.getByRole('checkbox', { name: 'Main Order total', exact: true }).check();
    await page.getByLabel('Spending cap in tokens').fill('1000000');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByRole('button', { name: 'Lock plan and run' })).toBeEnabled();
    await page
      .getByRole('navigation', { name: 'Experiment' })
      .getByRole('link', { name: 'Settings' })
      .click();
    await expect(region(page, 'Configs under test')).toContainText('Runner fewer steps v1');
    await expect(page.getByRole('button', { name: 'Save setup' })).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.getByRole('button', { name: 'Copy experiment' }).click();
    await page.getByRole('button', { name: 'Open duplicate' }).click();
    await expect(heading(page, 'Copy of Limited runner')).toBeVisible();
    await expect(region(page, 'Configs')).toContainText('2 distinct runs');
  } finally {
    await assign('engineer');
    expect((await admin.request.delete('/api/roles/' + role.id)).ok()).toBe(true);
    await admin.close();
  }
});
