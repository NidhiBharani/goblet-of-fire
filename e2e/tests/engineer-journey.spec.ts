import { expect, test } from '@playwright/test';
import { compose } from '../compose.js';
import { expectExperimentScreen } from '../experiment-screen.js';
import { signIn } from '../sign-in.js';
import { readPassedOrderTotal, valueOf } from '../trial-page.js';

/** A real trial. */
test.setTimeout(120_000);

test('an engineer reads the config and the task, runs and reads a trial, and is refused the status page', async ({
  page,
}) => {
  const heading = (name: string | RegExp) => page.getByRole('heading', { level: 1, name });
  const navigation = page.getByRole('navigation', { name: 'Main' });

  await signIn(page, 'engineer');
  await navigation.getByRole('link', { name: 'Configs' }).click();
  await expect(heading('Configs')).toBeVisible();
  await page.getByRole('link', { name: 'House config' }).click();
  await expect(heading('House config')).toBeVisible();
  await expect(valueOf(page, 'Harness')).not.toBeEmpty();
  await expect(valueOf(page, 'Harness version')).toHaveText(/\d/);
  await expect(valueOf(page, 'Model')).toHaveText('deepseek-v4-pro');
  await expect(valueOf(page, 'Temperature')).toHaveText('Model default');
  await expect(valueOf(page, 'Thinking effort')).toHaveText('Model default');
  await expect(valueOf(page, 'Max output tokens')).toHaveText('Model default');
  await expect(valueOf(page, 'Step budget')).toHaveText('30');
  await expect(valueOf(page, 'Token budget')).toHaveText('200,000');
  // Nothing on the screen can change it.
  await expect(page.getByRole('main').getByRole('textbox')).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('button')).toHaveCount(0);

  await navigation.getByRole('link', { name: 'Tasks' }).click();
  await expect(heading('Tasks')).toBeVisible();
  await page.getByRole('link', { name: 'Order total' }).click();
  await expect(heading('Order total')).toBeVisible();
  await expect(page.getByText('Reply with the total of its amount column.')).toBeVisible();
  const check = page.getByRole('row').filter({ hasText: 'Total stated' });
  await expect(check).toContainText('Final answer matches');
  await expect(check).toContainText(String.raw`\b42\b`);
  await expect(valueOf(page, 'Network policy')).toHaveText('No internet');

  // Queued for as long as nothing takes trials.
  compose('pause', 'orchestrator');
  try {
    await page.getByRole('button', { name: 'Start trial' }).click();
    await expect(heading(/^Trial \d+$/)).toBeVisible();
    await expect(page).toHaveURL(/\/trials\/[\w-]+$/);
    await expect(page.getByRole('status')).toHaveText('Queued');
  } finally {
    compose('unpause', 'orchestrator');
  }
  await expect(page.getByRole('link', { name: 'House config, version 1' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Order total, version 1' })).toBeVisible();
  // The defaults of the Settings sheet, known before anything has run.
  const terms = page.getByRole('region', { name: 'Trial terms' });
  await expect(terms).toContainText(/Time limit\s*10 minutes/);
  await expect(terms).toContainText(/Processors\s*2/);
  await expect(terms).toContainText(/Memory\s*4 GB/);
  await expect(terms).toContainText(/Disk\s*10 GB/);
  await expect(terms).toContainText(/Retries after platform faults\s*3/);
  // Nothing loads the page again.
  await expect(page.getByRole('status')).toHaveText('Running', { timeout: 20_000 });
  await expect(page.getByRole('status')).toHaveText('Graded', { timeout: 30_000 });
  await readPassedOrderTotal(page);
  await page.getByRole('button', { name: 'Share' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('option').filter({ hasText: 'author@test.example' })).toHaveCount(
    1,
  );
  await expect(dialog.getByRole('option').filter({ hasText: 'reviewer@test.example' })).toHaveCount(
    0,
  );
  const author = dialog.getByRole('option').filter({ hasText: 'author@test.example' });
  await dialog.getByLabel('Recipient').selectOption((await author.getAttribute('value')) ?? '');
  await dialog.getByLabel('Message').fill('Please check the answer.');
  await dialog.getByRole('button', { name: 'Send email' }).click();
  await expect(dialog).toContainText('Email sent.');
  await page.keyboard.press('Escape');

  await expect(navigation.getByRole('link', { name: 'Setup' })).toBeHidden();
  await page.goto('/setup');
  await expect(heading('Permission required')).toBeVisible();
  await expect(page.getByRole('rowheader', { name: 'PostgreSQL' })).toBeHidden();
  await expect(page.getByRole('group', { name: 'Account' })).toContainText('Engineer');
});

test('an engineer runs a model comparison and follows a changed task to a failed trial and back', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await signIn(page, 'engineer');
  const region = (name: string) => page.getByRole('region', { name });
  const filter = page.getByRole('group', { name: 'Awaiting diagnosis' });
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await page.getByRole('button', { name: 'New experiment' }).click();
  await page.getByLabel('Name').fill('Customer recall');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await region('Agents').getByLabel('Shop assistant').check();
  await region('Preset comparison').getByRole('button', { name: 'Model comparison' }).click();
  await expect(region('Preset comparison')).toContainText('12 main tasks decide the verdict');
  await page.getByLabel('Expected outcome').fill('The second model recalls more orders.');
  await region('Tasks').getByLabel('Trials per main task').fill('1');
  await expect(region('Tasks')).toContainText('= 24 trials');
  await expectExperimentScreen(page, 'Customer recall', 'Draft');
  const estimate = region('Cost estimate');
  await estimate.getByLabel('Spending cap in tokens').fill('1000000');
  await expect(estimate).toContainText('12 trials ×');
  await expect(estimate).toContainText('÷ 4 concurrent trials =');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved');
  await page.getByRole('button', { name: 'Lock plan and run' }).click();
  await expect(page).toHaveURL(/\/run$/);
  await expect(region('Event log')).toContainText('Started');
  await expect(async () => {
    await page.reload();
    await expect(region('Event log')).toContainText('Completed', { timeout: 2_000 });
  }).toPass({ timeout: 240_000 });
  await expectExperimentScreen(page, 'Customer recall', 'Completed');
  await page
    .getByRole('navigation', { name: 'Experiment' })
    .getByRole('link', { name: 'Results' })
    .click();
  // Ten of the twelve tasks move from a failure to a pass.
  await expect(region('Low-signal tasks')).toContainText(/Always (passed|failed)/);
  await expect(async () => {
    await page.reload();
    await expect(region('Verdict')).toContainText('Better', { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expectExperimentScreen(page, 'Customer recall', 'Completed');
  await expect(region('Verdict')).toContainText('+83.3 points');
  await expect(filter).toHaveText('Awaiting diagnosis: none');
  const name = 'Recall 01, second model only';
  const changed = region('Main tasks').getByRole('row').filter({ hasText: name });
  await expect(changed).toContainText('+100');
  await changed.getByRole('button', { name }).click();
  const trials = page.getByRole('table', { name: 'Trials of ' + name });
  await expect(trials).toBeVisible();
  await expect(filter).toBeVisible();
  await trials
    .getByRole('row')
    .filter({ hasText: 'Failed: wrong result' })
    .getByRole('link')
    .click();
  await expect(page.getByRole('main')).toContainText('Failed: wrong result');
  await expect(region('Timeline')).toContainText('Model call');
  await page.locator('.crumb').getByRole('link', { name: 'Customer recall' }).click();
  await expect(trials).toBeVisible();
  await expect(region('Verdict')).toContainText('Better');
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await expect(page.getByRole('row').filter({ hasText: 'Customer recall' })).toContainText(
    'Better',
  );
  await expect(filter).toBeVisible();
  await expectExperimentScreen(page, 'Experiments');
  await page.getByRole('navigation', { name: 'Main' }).getByText('Tasks').click();
  await expect(region('Low-signal tasks')).toContainText(/Always (passed|failed)/);
});
