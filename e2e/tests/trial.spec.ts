import { expect, test, type Page } from '@playwright/test';
import { compose } from '../compose.js';
import { signIn } from '../sign-in.js';

/** Real trials, some of them long. */
test.setTimeout(120_000);

/** Signs in as an Engineer and starts a trial of a task, which leaves its page open. */
async function startTrial(page: Page, taskName: string): Promise<void> {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Tasks' }).click();
  await page.getByRole('link', { name: taskName, exact: true }).click();
  await page.getByRole('button', { name: 'Start trial' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Trial \d+$/ })).toBeVisible();
}

test('an engineer reads the config and the task, and starts a trial', async ({ page }) => {
  const heading = (name: string) => page.getByRole('heading', { level: 1, name });
  const navigation = page.getByRole('navigation', { name: 'Main' });
  /** The value shown beside a name. */
  const valueOf = (name: string) =>
    page
      .getByRole('term')
      .filter({ hasText: new RegExp(`^${name}$`) })
      .locator('+ dd');

  await signIn(page, 'engineer');
  await expect(heading('Configs')).toBeVisible();
  await page.getByRole('link', { name: 'House config' }).click();
  await expect(heading('House config')).toBeVisible();
  await expect(valueOf('Harness')).not.toBeEmpty();
  await expect(valueOf('Harness version')).toHaveText(/\d/);
  await expect(valueOf('Model')).toHaveText('deepseek-v4-pro');
  await expect(valueOf('Temperature')).toHaveText('Model default');
  await expect(valueOf('Thinking effort')).toHaveText('Model default');
  await expect(valueOf('Max output tokens')).toHaveText('Model default');
  await expect(valueOf('Step budget')).toHaveText('30');
  await expect(valueOf('Token budget')).toHaveText('200,000');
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
  await expect(valueOf('Policy')).toHaveText('No internet');

  // Queued for as long as nothing takes trials.
  compose('pause', 'orchestrator');
  try {
    await page.getByRole('button', { name: 'Start trial' }).click();
    await expect(page.getByRole('heading', { level: 1, name: /^Trial \d+$/ })).toBeVisible();
    await expect(page).toHaveURL(/\/trials\/[\w-]+$/);
    await expect(page.getByRole('status')).toHaveText('Queued');
  } finally {
    compose('unpause', 'orchestrator');
  }
  await expect(page.getByRole('link', { name: 'House config, version 1' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Order total, version 1' })).toBeVisible();
  // Nothing loads the page again.
  await expect(page.getByRole('status')).toHaveText('Running', { timeout: 20_000 });
  await expect(page.getByRole('status')).toHaveText('Graded', { timeout: 30_000 });
  await expect(valueOf('Result')).toHaveText('Passed');
  const result = page.getByRole('row').filter({ hasText: 'Total stated' });
  await expect(result).toContainText('Final answer matches');
  await expect(result).toContainText(String.raw`\b42\b`);
  await expect(result).toContainText('The total is 42.');
  await expect(result).toContainText('The final answer matches the pattern.');
  await expect(result).toContainText('Passed');
});

test('a trial under Limited shows its policy, its domains and what they mean', async ({ page }) => {
  await startTrial(page, 'Address probe, limited');

  const network = page.getByRole('region', { name: 'Network policy' });
  await expect(network).toContainText('Limited', { timeout: 30_000 });
  await expect(network.getByText('allowed.example', { exact: true })).toBeVisible();
  await expect(network).toContainText(
    'A result under Limited is less repeatable: the sites it reaches can change.',
  );
});

test('a task that needs more than the platform allows says so and starts nothing', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Tasks' }).click();
  await page.getByRole('link', { name: 'Address probe, internet' }).click();

  await page.getByRole('button', { name: 'Start trial' }).click();

  await expect(page.getByRole('alert')).toContainText(
    'the task needs the network policy Internet, and the widest this platform allows is Limited',
  );
  await expect(
    page.getByRole('heading', { level: 1, name: 'Address probe, internet' }),
  ).toBeVisible();
});

test('the screen goes on following a trial after the API was away', async ({ page }) => {
  await startTrial(page, 'Rate limit');
  await expect(page.getByRole('status')).toHaveText('Running', { timeout: 20_000 });

  compose('stop', 'api');
  await expect(page.getByRole('alert')).toContainText('did not answer', { timeout: 20_000 });
  compose('start', 'api');

  await expect(page.getByRole('status')).toHaveText('Graded', { timeout: 60_000 });
  await expect(page.getByRole('alert')).toBeHidden();
});
