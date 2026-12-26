import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';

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

  await page.getByRole('button', { name: 'Start trial' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Trial \d+$/ })).toBeVisible();
  await expect(page).toHaveURL(/\/trials\/[\w-]+$/);
  await expect(page.getByRole('status')).toHaveText(/Queued|Running|Completed|Graded/);
  await expect(page.getByRole('link', { name: 'House config, version 1' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Order total, version 1' })).toBeVisible();

  await expect(async () => {
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('Graded', { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(valueOf('Result')).toHaveText('Passed');
  const result = page.getByRole('row').filter({ hasText: 'Total stated' });
  await expect(result).toContainText('Final answer matches');
  await expect(result).toContainText(String.raw`\b42\b`);
  await expect(result).toContainText('The total is 42.');
  await expect(result).toContainText('The final answer matches the pattern.');
  await expect(result).toContainText('Passed');
});

test('a trial under Limited shows its policy, its domains and what they mean', async ({ page }) => {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Tasks' }).click();
  await page.getByRole('link', { name: 'Address probe, limited' }).click();
  await page.getByRole('button', { name: 'Start trial' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Trial \d+$/ })).toBeVisible();

  const network = page.getByRole('region', { name: 'Network policy' });
  await expect(async () => {
    await page.reload();
    await expect(network).toContainText('Limited', { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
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
