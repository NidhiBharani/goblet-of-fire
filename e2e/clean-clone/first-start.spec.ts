import { named, text } from '../response-fields.js';
import { openMatrix } from '../choose-matrix.js';
import { region, waitForVerdict } from '../results-page.js';
import { cleanupProbe } from '../cleanup-probe.js';
import { setPassword } from '../sign-in.js';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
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

// A clean installation has no tasks. Each filtered test can prepare the same example independently.
async function publishExample(request: APIRequestContext) {
  const url = publishedAddress() + '/api';
  const session: unknown = await (await request.get(url + '/session')).json();
  if (!session || typeof session !== 'object' || !('projects' in session))
    throw Error('Missing session');
  const project = text(named(session.projects, 'Sample project'), 'id');
  const base = url + '/projects/' + project;
  const tasks: unknown = await (await request.get(base + '/tasks')).json();
  if (named(tasks, 'Add three amounts')) return;
  const created = await request.post(base + '/tasks', {
    data: {
      key: 'SUM-01',
      name: 'Add three amounts',
      taskSetId: project,
      reviewMode: 'none',
      tags: { focus: 'Arithmetic', measures: 'control' },
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const task = base + '/tasks/' + text(await created.json(), 'taskId');
  const draft = await request.put(task + '/draft', {
    data: {
      steps: [
        {
          prompt: 'Add 12, 9 and 21. Reply exactly “The total is N.” with N replaced by the sum.',
          checks: [{ name: 'Total', type: 'final_answer_equals', expected: 'The total is 42.' }],
          answer: { finalAnswer: 'The total is 42.' },
        },
      ],
    },
  });
  expect(draft.ok(), await draft.text()).toBe(true);
  const saved = await request.post(task + '/versions', {
    data: { basedOnVersionId: null, note: 'Arithmetic' },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  const version = base + '/task-versions/' + text(await saved.json(), 'versionId');
  expect((await request.post(version + '/validation')).ok()).toBe(true);
  await expect
    .poll(async () => text(await (await request.get(version + '/validation')).json(), 'state'), {
      timeout: 60_000,
    })
    .toBe('passed');
  expect((await request.post(version + '/ready')).ok()).toBe(true);
  const published = await request.post(base + '/task-sets/' + project + '/versions', {
    data: { note: 'Arithmetic' },
  });
  expect(published.ok(), await published.text()).toBe(true);
}

async function runExampleTrial(page: Page, result: string): Promise<void> {
  await publishExample(page.request);
  await page.getByRole('link', { name: 'Task Sets' }).click();
  await page.getByRole('link', { name: 'Add three amounts' }).click();
  await page.getByLabel('Model config version', { exact: true }).selectOption('House model v1');
  await page.getByLabel('Harness config version', { exact: true }).selectOption('House harness v1');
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

test('a default start has one account, no tasks and no canned model', async ({ page }) => {
  const link = /http:\/\/localhost:\d+(\/start\/\S+)/.exec(setupLog())?.[1] ?? '';
  await page.goto(link);
  await expect(page.getByLabel('Email')).toHaveValue(admin);
  await page.getByLabel('New password').fill(password);
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(heading(page, 'Setup')).toBeVisible();

  await page.getByRole('link', { name: 'Task Sets' }).click();
  await expect(page.getByText('No tasks yet', { exact: true })).toBeVisible();
  await page.getByLabel('Destination set').selectOption({ label: 'Project tasks' });
  await expect(page.getByRole('button', { name: 'Preview sample tasks' })).toHaveCount(0);
  await expect(page.getByLabel('Choose folder')).toBeEnabled();
  await expect(page.getByLabel('Choose ZIP')).toBeEnabled();
  await expect(page.getByLabel('Choose Excel')).toBeEnabled();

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

  await runExampleTrial(page, 'Not scored: provider fault');
  await expect(page.getByRole('region', { name: 'Grader results' })).toContainText(
    'No proxy link is set',
  );
});

async function enableCannedModel() {
  await prepareAdmin();
  appendFileSync(join(process.env['PLATFORM_FOLDER'] ?? '', '.env'), '\nCANNED_MODEL=1\n');
  compose('up', '--wait', '--wait-timeout', '180');
}

test.describe('Canned model', () => {
  test.beforeAll(enableCannedModel);

  test('with the canned model switched on in .env, a newly published task passes', async ({
    page,
  }) => {
    await signIn(page, admin);
    await expect(proxyLink(page)).toContainText('Canned model');
    await runExampleTrial(page, 'Passed');
  });

  test('a fresh project compares three budgets and takes the scored settings into Playground', async ({
    page,
  }) => {
    await signIn(page, admin);
    await publishExample(page.request);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Experiments' })
      .click();
    await button('New experiment').click();
    await page.getByLabel('Name', { exact: true }).fill('Arithmetic budgets');
    await button('Create draft').click();
    const tasks = region(page, 'Tasks');
    await tasks.getByLabel('Main Add three amounts', { exact: true }).check();
    await tasks.getByLabel('Trials per main task').fill('1');
    await page.getByLabel('Expected outcome').fill('Ten steps are enough for this task.');
    await page.getByLabel('Spending cap in tokens').fill('1000000');
    await button('Save draft').click();
    await expect(page.getByRole('status')).toHaveText('Saved');

    const choices = await openMatrix(page, ['House model v1'], ['House harness v1']);
    await choices.getByText('Settings to vary').click();
    await choices.getByLabel('Step budget').fill('10, 20, 30');
    await button('Preview matrix').click();
    await choices.getByLabel('Compare by step budget').check();
    await expect(choices).toContainText('3 distinct runs · 3 trials · 3 planned comparisons');
    await button('Apply matrix').click();
    await expect(choices).toBeHidden();
    await button('Lock plan and run').click();
    await expect(
      page.getByRole('main').getByText('Completed', { exact: true }).first(),
    ).toBeVisible({ timeout: 120_000 });
    await page
      .getByRole('navigation', { name: 'Experiment' })
      .getByRole('link', { name: 'Results' })
      .click();
    await waitForVerdict(page, 30_000);

    const matrix = region(page, 'Task matrix');
    await expect(matrix).toContainText('3 distinct runs · 3 trials');
    await matrix.getByRole('button', { name: /Trials and settings for .*Step budget 10/ }).click();
    const cell = page.getByRole('dialog', { name: 'Trials and settings' });
    await expect(cell).toContainText('Passed');
    await button('Save evaluated settings').click();
    await cell.getByLabel('Save model config').check();
    await cell.getByLabel('Model config name').fill('Arithmetic model');
    await cell.getByLabel('Save harness config').check();
    await cell.getByLabel('Harness config name').fill('Ten steps');
    await cell.getByLabel('Reason').fill('Passed the arithmetic task');
    await button('Save to library').click();
    await cell.getByRole('link', { name: 'Open in Playground' }).click();
    await expect(page.getByLabel('Model config version').locator('option:checked')).toHaveText(
      'Arithmetic model · v1',
    );
    await expect(page.getByLabel('Harness config version').locator('option:checked')).toHaveText(
      'Ten steps · v1',
    );
    await page.locator('summary').filter({ hasText: 'Harness settings' }).click();
    await expect(page.getByLabel('Step budget', { exact: true })).toHaveValue('10');
    await page.getByRole('link', { name: 'Deploy to API' }).click();
    const release = page.getByRole('dialog', { name: 'New deployment' });
    await expect(release.getByText('Model and harness settings')).toBeVisible();
    await expect(release).not.toContainText('Not evaluated');
  });
});

test('the trials left nothing behind', async ({ request }) => {
  const leftBehind = await cleanupProbe(request, admin, password, 'Add three amounts', async () => {
    await enableCannedModel();
    const signedIn = await request.post(publishedAddress() + '/api/session', {
      data: { email: admin, password },
    });
    expect(signedIn.ok()).toBe(true);
    await publishExample(request);
  });
  await expect.poll(leftBehind, { timeout: 60_000 }).toEqual([]);
});
