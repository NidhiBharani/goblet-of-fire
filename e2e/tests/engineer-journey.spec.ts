import { expect, test } from '@playwright/test';
import { compose } from '../compose.js';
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
  await expect(valueOf(page, 'Policy')).toHaveText('No internet');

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
  await page.keyboard.press('Escape');

  await expect(navigation.getByRole('link', { name: 'Setup' })).toBeHidden();
  await page.goto('/setup');
  await expect(heading('Permission required')).toBeVisible();
  await expect(page.getByRole('rowheader', { name: 'PostgreSQL' })).toBeHidden();
  await expect(page.getByRole('group', { name: 'Account' })).toContainText('Engineer');
});
