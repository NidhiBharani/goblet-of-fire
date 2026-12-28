import { scriptAdapter } from '../adapter-fixtures.js';
import { test, expect, type Page } from '@playwright/test';
import { signIn } from '../sign-in.js';

// A key is shown once. Keep it out of browser traces and request logs.
test.use({ trace: 'off' });
test.setTimeout(180000);
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function configId(page: Page, name: string) {
  const href = await link(page, name).getAttribute('href');
  const id = href?.split('/').at(-1);
  if (!id) throw new Error('Missing config version');
  return id;
}

test('an Engineer issues scoped keys, calls the agent and restores an earlier live config', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  await link(page, 'Configs').click();
  const script = await configId(page, 'Script tools');
  const house = await configId(page, 'House config');
  const root = new URL(page.url()).pathname.replace(/\/configs$/, '');
  await page.goto(root + '/api');
  const agent = page.getByRole('row').filter({ hasText: 'Shop assistant' });
  await expect(agent).toContainText('No live config');
  const path = await agent.getByRole('link', { name: 'API' }).getAttribute('href');
  if (!path) throw new Error('Missing API address');
  const controls = '/api' + path.slice(0, -4);
  for (const configVersionId of [script, house]) {
    expect(
      (
        await page.request.post(controls + '/live-config', {
          data: { configVersionId, confirmed: true },
        })
      ).ok(),
    ).toBe(true);
  }
  await expect(
    page
      .getByRole('navigation', { name: 'Chat and API' })
      .getByRole('link', { name: 'API', exact: true }),
  ).toBeVisible();
  await expect(agent.locator('.badge.warn')).toHaveText('No live config');
  const role = '00000000-0000-4000-8000-000000000001';
  await page.route('**/api/roles', (route) =>
    route.fulfill({
      json: [
        {
          id: role,
          name: 'Integrator',
          builtIn: false,
          grants: { 'chat.use': 'yes', 'api.manage': 'yes', 'chat.details': 'yes' },
        },
      ],
    }),
  );
  await page.route('**/api/projects/*/people', async (route) => {
    const response = await route.fetch();
    const data: unknown = await response.json();
    if (!Array.isArray(data)) throw new Error('Missing members');
    const members: unknown[] = data;
    await route.fulfill({
      response,
      json: [
        ...members,
        {
          id: role,
          name: 'Integrator member',
          email: 'member@test.example',
          admin: false,
          lastAdmin: false,
          state: 'active',
          roles: [{ projectId: root.split('/').at(-1), role }],
        },
      ],
    });
  });
  await page.goto(path);
  const address = page.locator('code.mono');
  await expect(address).toContainText('/api/v1/agents/shop-assistant/chat');
  await expect(page.locator('pre').first()).toContainText('curl');
  for (const [language, text] of [
    ['JavaScript', 'fetch('],
    ['Python', 'urlopen'],
  ] as const) {
    await button(page, language).click();
    await expect(page.locator('pre').first()).toContainText(text);
  }
  await button(page, 'Chat only').click();
  await expect(page.locator('pre').last()).not.toContainText('"steps"');
  await button(page, 'With details').click();
  await expect(page.locator('pre').last()).toContainText('"usage"');
  await page.getByLabel('Calls per minute').fill('15');
  await page.getByLabel('Daily spend, $').fill('3');
  await button(page, 'Save limits').click();
  await expect(page.getByText('Limits saved.')).toBeVisible();
  await expect(page.getByText(/Spent today/)).toBeVisible();
  const access = page.getByRole('table').filter({
    has: page.getByRole('columnheader', { name: 'User or key' }),
  });
  await expect(access.getByRole('columnheader')).toHaveText([
    'User or key',
    'Chat',
    'API',
    'Details',
    'Key',
  ]);
  const accessRow = (name: string) =>
    access.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) });
  await expect(accessRow('Integrator member').getByRole('cell')).toHaveText([
    'Yes',
    'Yes',
    'Yes',
    '',
  ]);
  await expect(accessRow('Engineer').getByRole('cell')).toHaveText(['Yes', 'Yes', 'Yes', '']);
  await expect(accessRow('Decision maker').getByRole('cell')).toHaveText(['Yes', 'No', 'Yes', '']);
  await expect(accessRow('Reviewer').getByRole('cell')).toHaveText(['Yes', 'No', 'No', '']);
  for (const detailed of [false, true]) {
    const name = detailed ? 'Analysis app' : 'Shop app';
    await button(page, 'Create key').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Key name').fill(name);
    if (detailed) await dialog.getByLabel('Include reply details').check();
    await dialog.getByRole('button', { name: 'Create key' }).click();
    await expect(dialog.getByRole('button', { name: 'Copy key' })).toBeVisible();
    const result = await dialog.getByLabel('New API key').evaluate(
      async (input, url) => {
        if (!(input instanceof HTMLInputElement)) throw new Error('No key');
        const res = await fetch(url, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + input.value, 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: '[canned-model: chat-turns]' }),
        });
        const body: unknown = await res.json();
        return body;
      },
      await address.innerText(),
    );
    expect(result).toMatchObject({ reply: 'First reply.', config: { name: 'House config' } });
    if (detailed) expect(result).toHaveProperty('usage');
    else expect(result).not.toHaveProperty('steps');
    await button(page, 'Done').click();
    await page.reload();
    await expect(page.getByLabel('New API key')).toHaveCount(0);
    const row = accessRow(name);
    await expect(row.getByRole('cell')).toHaveText([
      'No',
      'Yes',
      detailed ? 'Yes' : 'No',
      'Revoke',
    ]);
    await row.getByRole('button', { name: 'Revoke' }).click();
    await expect(dialog).toContainText(name);
    await button(page, 'Cancel').click();
    await row.getByRole('button', { name: 'Revoke' }).click();
    await button(page, 'Revoke key').click();
    await expect(row.getByRole('cell')).toHaveText(['No', 'No', 'No', 'Revoked']);
  }
  const previous = page
    .getByRole('row')
    .filter({ hasText: 'Script tools' })
    .filter({ hasText: 'Previous' });
  await previous.getByRole('button', { name: 'Restore' }).click();
  await button(page, 'Confirm and make live').click();
  await expect(page.getByRole('row').filter({ hasText: 'Script tools' }).first()).toContainText(
    'Live',
  );
  await link(page, 'Live configs').click();
  await expect(agent).toContainText('Script tools');
  await expect(agent.getByRole('cell', { name: '2', exact: true })).toBeVisible();
  await agent.locator('summary').click();
  await expect(agent).toContainText('Step budget');
  // The lists of configs and of versions say what is live too.
  const live = page.url();
  await link(page, 'Configs').click();
  const saved = page.getByRole('region', { name: 'Saved configs' });
  const config = (name: string) => saved.getByRole('row').filter({ hasText: name });
  await expect(config('Script tools')).toContainText('Live for Shop assistant');
  await expect(config('House config')).not.toContainText('Shop assistant');
  await page.goto(root + '/configs/' + script + '/versions');
  await expect(page.getByRole('row', { name: /Version 1/ })).toContainText(
    'Live for Shop assistant',
  );
  await page.goto(live);
  // Exercise a retirement without changing a model used by other browser flows.
  await page.route('**/agents/*/live-config', async (route) => {
    const response = await route.fetch();
    const rows: unknown = await response.json();
    if (!Array.isArray(rows)) throw new Error('Missing history');
    const entries: unknown[] = rows;
    for (const row of entries) {
      if (
        row &&
        typeof row === 'object' &&
        'state' in row &&
        row.state === 'previous' &&
        'config' in row &&
        row.config &&
        typeof row.config === 'object'
      )
        Object.assign(row.config, { reason: 'Model retired.' });
    }
    await route.fulfill({ response, json: rows });
  });
  await agent.getByRole('link', { name: 'API' }).click();
  await expect(page.getByText('Model retired.').first()).toBeVisible();
  await expect(button(page, 'Restore')).toHaveCount(0);
});

const message = (page: Page) => page.getByRole('textbox', { name: 'Message' });
const saved = (page: Page) => page.getByRole('combobox', { name: 'Saved config' });
const waitForReply = { timeout: 60000 };

test('a Decision maker tries a saved config privately and replays under unsaved settings', async ({
  page,
}) => {
  await signIn(page, 'decision maker');
  await link(page, 'Configs').click();
  const version = await configId(page, 'Script tools');
  const root = new URL(page.url()).pathname.replace(/\/configs$/, '');
  await page.goto(root + '/playground?version=' + version);
  await expect(saved(page)).toHaveValue(version);
  await expect(link(page, 'Deploy this version')).toHaveAttribute(
    'href',
    root + '/deployments?version=' + version,
  );
  await expect(page.getByText(scriptAdapter.memory)).toBeVisible();
  await message(page).fill('[canned-model: chat-turns]');
  await message(page).press('Enter');
  await expect(page.getByText('Reply in progress…')).toBeVisible();
  await expect(page.getByText('First reply.', { exact: true }).first()).toBeVisible(waitForReply);
  await expect(page.getByRole('region', { name: 'Active config' })).toContainText(
    scriptAdapter.label + ' ' + scriptAdapter.version,
  );
  const details = page.getByRole('region', { name: 'Reply details' });
  await expect(details).toContainText('Model call');
  for (const label of ['Time', 'Tokens', 'Cost', 'Steps'])
    await expect(details).toContainText(label);
  await message(page).fill('Continue');
  await button(page, 'Send').click();
  await expect(details).toContainText('Reply 2 of 2', waitForReply);
  await button(page, 'View details').press('Enter');
  await expect(details).toContainText('Reply 1 of 2');
  await button(page, 'New session').click();
  await expect(page.getByText(/Session 2/)).toBeVisible();
  await page.locator('summary').filter({ hasText: 'More settings' }).click();
  await page.getByLabel('Step budget', { exact: true }).fill('19');
  await expect(link(page, 'Deploy this version')).toHaveCount(0);
  await button(page, 'Apply and replay').click();
  await expect(page.getByRole('region', { name: 'Active config' })).toContainText('Unsaved');
  await expect(details).toContainText('Reply 2 of 2', waitForReply);
  await expect(page.getByRole('log')).toContainText('Second reply.');
  await expect(page.getByRole('log')).toContainText('Session 2');
  await page
    .getByRole('combobox', { name: 'Model', exact: true })
    .selectOption({ label: 'qwen4-max' });
  await expect(page.getByText(/× qwen4-max × memory off/)).toBeVisible();
  await expect(page.getByText(/resets custom settings/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Active config' })).toContainText(
    'deepseek-v4-pro',
  );
  await button(page, 'End chat').click();
  await expect(page.getByText('Chat ended by you.')).toBeVisible();
  await button(page, 'New chat').click();
  await expect(page.getByRole('log')).not.toContainText('First reply.');
  await page.reload();
  const previous = page.getByLabel('Previous conversation');
  const original = previous.locator('option').filter({ hasText: 'Script tools v1' }).first();
  await expect(original).toBeAttached();
  await previous.selectOption({ label: (await original.innerText()).trim() });
  await expect(page.getByRole('log')).toContainText('Second reply.');
  await button(page, 'End chat').click();
  await expect(page.getByText('Chat ended by you.')).toBeVisible();
});

test('a Reviewer chats, sees the config, requests access and sees refusals without reply details', async ({
  page,
}) => {
  await signIn(page, 'reviewer');
  let detailsRead = false;
  page.on('request', (request) => {
    if (request.url().endsWith('/details')) detailsRead = true;
  });
  await link(page, 'Chat and API').click();
  await link(page, 'Playground').click();
  await saved(page).selectOption({ label: 'Script tools v1' });
  const config = page.getByRole('region', { name: 'Active config' });
  for (const name of ['Harness', 'deepseek-v4-pro', 'Step budget'])
    await expect(config).toContainText(name);
  await expect(link(page, 'Deploy this version')).toHaveCount(0);
  await expect(link(page, 'API')).toHaveCount(0);
  await page.route(
    '**/chats/*/messages',
    (route) =>
      route.fulfill({
        status: 429,
        json: { message: 'This agent reached its calls per minute limit.', retryAfter: 10 },
      }),
    { times: 1 },
  );
  await message(page).fill('[canned-model: chat-turns]');
  await button(page, 'Send').click();
  await expect(page.getByRole('alert')).toContainText('Try again in 10 seconds.');
  await button(page, 'Send').click();
  await expect(page.getByRole('log')).toContainText('First reply.', waitForReply);
  await expect(button(page, 'Details shown')).toHaveCount(0);
  await expect(page.getByText(/requires permission/)).toBeVisible();
  await button(page, 'Request access').press('Enter');
  await expect(page.getByText(/Access requested/)).toBeVisible();
  await button(page, 'New chat').click();
  await expect(page.getByRole('log')).toContainText('Send a message');
  await message(page).fill('[canned-model: refusal]');
  await button(page, 'Send').click();
  await expect(page.getByRole('log')).toContainText('could not finish this reply', waitForReply);
  expect(detailsRead).toBe(false);
});

test('Playground keeps its heading and tabs and retries an options failure', async ({ page }) => {
  await signIn(page, 'engineer');
  await page.route('**/chat-options', (route) => route.fulfill({ status: 500 }));
  await link(page, 'Chat and API').click();
  await link(page, 'Playground').click();
  await expect(page.getByRole('heading', { name: 'Playground', exact: true })).toBeVisible();
  await expect(link(page, 'Chat')).toBeVisible();
  await expect(button(page, 'Try again')).toBeVisible();
  await page.unroute('**/chat-options');
  await button(page, 'Try again').click();
  await expect(saved(page)).toBeVisible();
});

test('Chat shows the deployment, preserves the original version and keeps history readable while disabled', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  await link(page, 'Configs').click();
  const first = await configId(page, 'Script tools');
  const second = await configId(page, 'House config');
  const root = new URL(page.url()).pathname.replace(/\/configs$/, '');
  const deployments = '/api' + root + '/deployments';
  const name = 'Chat history';
  const response = await page.request.post(deployments, {
    data: { name, channel: 'chat', configVersionId: first, enabled: true, confirmed: true },
  });
  expect(response.ok()).toBe(true);
  await page.goto(root + '/chat');
  const choice = page.getByRole('combobox', { name: 'Chat deployment' });
  await choice.selectOption({ label: name });
  const id = await choice.inputValue();
  const change = async (body: object) => {
    expect(
      (await page.request.put(deployments + '/' + id, { data: { ...body, confirmed: true } })).ok(),
    ).toBe(true);
    await page.reload();
    await expect(choice).toHaveValue(id);
  };
  const active = page.getByRole('region', { name: 'Active config' });
  await expect(active).toContainText('Script tools v1');
  await expect(saved(page)).toHaveCount(0);
  await message(page).fill('[canned-model: chat-turns]');
  await button(page, 'Send').click();
  await expect(page.getByRole('log')).toContainText('First reply.', waitForReply);
  await change({ configVersionId: second });
  await expect(active).toContainText('House config v1');
  const history = page.getByLabel('Previous conversation');
  await history.selectOption({ index: 1 });
  await expect(page.getByRole('log')).toContainText('First reply.');
  await expect(active).toContainText('Script tools v1');
  await expect(button(page, 'Replay with current version')).toBeVisible();
  await expect(message(page)).toBeDisabled();
  await change({ enabled: false });
  await history.selectOption({ index: 1 });
  await expect(page.getByRole('log')).toContainText('First reply.');
  await expect(button(page, 'Replay with current version')).toHaveCount(0);
  await expect(button(page, 'New session')).toBeDisabled();
  await expect(message(page)).toBeDisabled();
  await button(page, 'End chat').click();
  await expect(page.getByText(/Chat ended by you/)).toBeVisible();
});
