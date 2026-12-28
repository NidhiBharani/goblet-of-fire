import { cleanupProbe } from '../cleanup-probe.js';
import { setPassword } from '../sign-in.js';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { compose, publishedAddress, services, setupLog } from '../compose.js';

/** Real trials, tried again after each provider fault. */
test.setTimeout(180_000);

const admin = 'admin@example.com';
const password = process.env['ADMIN_PASSWORD'] ?? '';
async function prepareAdmin() {
  await setPassword(setupLog(), password);
}

const heading = (page: Page, name: string | RegExp) =>
  page.getByRole('heading', { level: 1, name });

async function signIn(page: Page, email: string): Promise<void> {
  // Compose may replace the web container when it is started again, and Docker then picks a new port.
  const url = publishedAddress();
  if (email === admin) {
    const response = await page.request.post(url + '/api/session', { data: { email, password } });
    expect(response.status()).toBe(204);
    await page.goto(url);
    return;
  }
  await page.goto(url);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

async function runSeededTrial(page: Page, result: string): Promise<void> {
  await page.getByRole('link', { name: 'Task Sets' }).click();
  await page.getByRole('link', { name: 'Total a messy sales file' }).click();
  await page.getByRole('button', { name: 'Start trial' }).click();
  await expect(heading(page, /^Trial \d+$/)).toBeVisible();
  await expect(page.locator('.page-head').getByRole('status')).toHaveText(result, {
    timeout: 120_000,
  });
}

const proxyLink = (page: Page) =>
  page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Proxy link' }) });

test('the platform starts from .env.example as it is, and shows the sign-in page', async ({
  page,
}) => {
  await page.goto('/');

  await expect(heading(page, 'Sign in')).toBeVisible();
});

test('a default start has one account, 32 tasks and no canned model', async ({ page }) => {
  const link = /http:\/\/localhost:\d+(\/start\/\S+)/.exec(setupLog())?.[1] ?? '';
  await page.goto(link);
  await expect(page.getByLabel('Email')).toHaveValue(admin);
  await page.getByLabel('New password').fill(password);
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(heading(page, 'Setup')).toBeVisible();

  await page.getByRole('link', { name: 'Task Sets' }).click();
  await expect(page.getByRole('main').getByRole('link')).toHaveCount(32);
  await expect(page.getByRole('cell', { name: /^Project tasks/ })).toHaveCount(32);
  await page.getByLabel('Destination set').selectOption({ label: 'Project tasks' });
  await page.getByRole('button', { name: 'Preview sample tasks' }).click();
  const changes = page.getByRole('list', { name: 'Draft changes' });
  await expect(changes.getByText('Start my draft', { exact: true })).toHaveCount(32);
  await page.getByRole('button', { name: 'Cancel import' }).click();
  await expect(page.getByRole('link', { name: 'My draft' })).toHaveCount(0);

  // Setup names every account made for tests. No route lists accounts yet.
  expect(setupLog()).not.toContain('test.example');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, 'engineer@test.example');
  await expect(page.getByRole('alert')).toContainText('Incorrect email or password.');
  expect(services()).not.toContain('canned-model');
});

test('under the default network policy the list of outside addresses stays empty, and the page says why', async ({
  page,
}) => {
  await prepareAdmin();
  await signIn(page, admin);
  await page.getByRole('link', { name: 'Project settings' }).click();

  const addresses = page.getByRole('textbox', { name: 'Outside addresses', exact: true });
  await expect(addresses).toHaveValue('');
  await expect(addresses).not.toBeEditable();
  await expect(addresses).toHaveAccessibleDescription(
    /widest network policy of this platform is No internet/,
  );
});

test('with no proxy link the setup page says so, and a trial is not scored for that reason', async ({
  page,
}) => {
  await prepareAdmin();
  await signIn(page, admin);

  await expect(proxyLink(page)).toContainText('Action needed');
  const proxy = page.getByRole('region', { name: 'LiteLLM proxy' });
  await expect(proxy.getByRole('definition')).toHaveText(['Not set', 'Not set']);
  await expect(proxyLink(page)).toContainText('No proxy link is set');
  await expect(page.locator('.page-head').getByRole('status')).toHaveText(
    /\d+ items? needs? action/,
  );

  await runSeededTrial(page, 'Not scored: provider fault');
  await expect(page.getByRole('region', { name: 'Grader results' })).toContainText(
    'No proxy link is set',
  );
});

async function enableCannedModel() {
  await prepareAdmin();
  appendFileSync(join(process.env['PLATFORM_FOLDER'] ?? '', '.env'), '\nCANNED_MODEL=1\n');
  compose('up', '--wait', '--wait-timeout', '180');
}

test('with the canned model switched on in .env, the seeded trial passes', async ({ page }) => {
  await enableCannedModel();

  await signIn(page, admin);

  await expect(proxyLink(page)).toContainText('Canned model');
  await runSeededTrial(page, 'Passed');
});

test('the trials left nothing behind', async ({ request }) => {
  const leftBehind = await cleanupProbe(
    request,
    admin,
    password,
    'Total a messy sales file',
    enableCannedModel,
  );
  await expect.poll(leftBehind, { timeout: 60_000 }).toEqual([]);
});
