import { channels } from '../channel-pair.js';
import { scriptAdapter } from '../adapter-fixtures.js';
import { test, expect, type Page } from '@playwright/test';
import { signIn } from '../sign-in.js';

// A key is shown once. Keep it out of browser traces and request logs.
test.use({ trace: 'off' });
test.setTimeout(180000);
test.use({ actionTimeout: 15000 });
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
test('an Engineer issues scoped keys and calls the selected API version', async ({ page }) => {
  const { root, pair } = await channels(page, 'Order assistants');
  const created = await page.request.post('/api' + root + '/deployments', {
    data: {
      name: 'Orders API',
      channel: 'api',
      ...pair,
      enabled: true,
      confirmed: true,
    },
  });
  expect(created.ok()).toBe(true);
  await page.goto(root + '/api-deployments');
  const deployment = page.getByRole('row').filter({ hasText: 'Orders API' });
  const accessLink = deployment.getByRole('link', { name: 'API access' });
  const path = await accessLink.getAttribute('href');
  const deploymentId = path?.split('/').at(-2);
  if (!deploymentId) throw new Error('Missing API address');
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
  await accessLink.click();
  await expect(page.getByRole('heading', { name: 'API access' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Config' })).toHaveCount(0);
  const address = page.locator('code.mono');
  await expect(address).toContainText('/api/v1/deployments/' + deploymentId + '/chat');
  await expect(page.locator('pre').first()).not.toContainText('"config"');
  await expect(page.locator('pre').first()).toContainText('curl');
  for (const [language, text] of [
    ['JavaScript', 'fetch('],
    ['Python', 'urlopen'],
  ] as const) {
    await button(page, language).click();
    await expect(page.locator('pre').first()).toContainText(text);
    await expect(page.locator('pre').first()).not.toContainText('"config"');
  }
  await button(page, 'Chat only').click();
  await expect(page.locator('pre').last()).not.toContainText('"steps"');
  await button(page, 'With details').click();
  await expect(page.locator('pre').last()).toContainText('"usage"');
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
    expect(result).toMatchObject({
      reply: 'First reply.',
      config: { name: 'Order assistants v1 / Order assistants v1', ...pair },
    });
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
  await link(page, 'Deployment settings').click();
  await expect(deployment).toContainText('Order assistants v1 / Order assistants v1');
  await deployment.getByRole('button', { name: 'Disable' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(deployment).toContainText('Disabled');
  await accessLink.click();
  await expect(page.getByText('Disabled', { exact: true })).toBeVisible();
  await expect(accessRow('Analysis app')).toContainText('Revoked');
  await page.unrouteAll({ behavior: 'wait' });
  await page.goto(root + '/dashboard');
  const usage = page
    .getByRole('region', { name: 'Deployment usage' })
    .getByRole('row')
    .filter({ hasText: 'Orders API' });
  await expect(usage).toContainText('Disabled');
  await expect(usage).toContainText('2 calls');
  await expect(usage).toContainText('$0.20');
  await expect(usage.getByRole('link', { name: 'API access' })).toHaveAttribute(
    'href',
    root + '/deployments/' + deploymentId + '/api',
  );
});

const message = (page: Page) => page.getByRole('textbox', { name: 'Message' });
const saved = (page: Page) => page.getByRole('combobox', { name: 'Harness config version' });
const waitForReply = { timeout: 60000 };

test('a Decision maker tries a saved config privately and replays under unsaved settings', async ({
  page,
}) => {
  const { root, playground, pair, model } = await channels(page, 'Playground script');
  const other = await model('qwen4-max', 'Alternate');
  await signIn(page, 'decision maker');
  await page.goto(playground);
  await expect(saved(page)).toHaveValue(pair.harnessConfigVersionId);
  await expect(link(page, 'Deploy to Chat')).toHaveAttribute(
    'href',
    root + '/chat-deployments?' + new URLSearchParams(pair).toString(),
  );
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
  await page.locator('summary').filter({ hasText: 'Harness settings' }).click();
  await expect(page.getByText(scriptAdapter.memory)).toBeVisible();
  await page.getByLabel('Step budget', { exact: true }).fill('19');
  await expect(link(page, 'Deploy to Chat')).toHaveCount(0);
  await expect(button(page, 'Save harness version')).toHaveCount(0);
  await button(page, 'Apply and replay').click();
  await expect(page.getByRole('region', { name: 'Active config' })).toContainText(
    'Private changes',
  );
  await expect(details).toContainText('Reply 2 of 2', waitForReply);
  await expect(page.getByRole('log')).toContainText('Second reply.');
  await expect(page.getByRole('log')).toContainText('Session 2');
  await page
    .getByRole('combobox', { name: 'Model config version', exact: true })
    .selectOption(other);
  await expect(page.getByText(/× qwen4-max × memory off/)).toBeVisible();
  await expect(page.getByLabel('Step budget', { exact: true })).toHaveValue('19');
  await expect(page.getByRole('region', { name: 'Active config' })).toContainText(
    'deepseek-v4-pro',
  );
  await button(page, 'End chat').click();
  await expect(page.getByText('Chat ended by you.')).toBeVisible();
  await button(page, 'New chat').click();
  await expect(page.getByRole('log')).not.toContainText('First reply.');
  await page.reload();
  const previous = page.getByLabel('Previous conversation');
  const original = previous.locator('option').filter({ hasText: 'Playground script v1' }).last();
  await expect(original).toBeAttached();
  await previous.selectOption({ label: (await original.innerText()).trim() });
  await expect(page.getByRole('log')).toContainText('Second reply.');
  await button(page, 'End chat').click();
  await expect(page.getByText('Chat ended by you.')).toBeVisible();
});

test('a Reviewer chats, sees the config, requests access and sees refusals without reply details', async ({
  page,
}) => {
  const { playground } = await channels(page, 'Review script');
  await signIn(page, 'reviewer');
  let detailsRead = false;
  page.on('request', (request) => {
    if (request.url().endsWith('/details')) detailsRead = true;
  });
  await page.goto(playground);
  const config = page.getByRole('region', { name: 'Active config' });
  for (const name of ['Harness', 'deepseek-v4-pro', 'Step budget'])
    await expect(config).toContainText(name);
  await expect(link(page, 'Deploy to Chat')).toHaveCount(0);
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
  const { playground } = await channels(page, 'Retry script');
  await page.route('**/chat-options', (route) => route.fulfill({ status: 500 }));
  await page.goto(playground);
  await expect(page.getByRole('heading', { name: 'Playground', exact: true })).toBeVisible();
  await expect(link(page, 'Chat').first()).toBeVisible();
  await expect(button(page, 'Try again')).toBeVisible();
  await page.unroute('**/chat-options');
  await button(page, 'Try again').click();
  await expect(saved(page)).toBeVisible();
});

test('Chat shows the deployment, preserves the original version and keeps history readable while disabled', async ({
  page,
}) => {
  const { root, pair, harness } = await channels(page, 'History script');
  const second = await harness('Updated script', 15);
  const deployments = '/api' + root + '/deployments';
  const name = 'Chat history';
  const response = await page.request.post(deployments, {
    data: { name, channel: 'chat', ...pair, enabled: true, confirmed: true },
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
  await expect(active).toContainText('History script v1 / History script v1');
  await expect(saved(page)).toHaveCount(0);
  await message(page).fill('[canned-model: chat-turns]');
  await button(page, 'Send').click();
  await expect(page.getByRole('log')).toContainText('First reply.', waitForReply);
  await change({ ...pair, harnessConfigVersionId: second });
  await expect(active).toContainText('History script v1 / Updated script v1');
  const history = page.getByLabel('Previous conversation');
  await history.selectOption({ index: 1 });
  await expect(page.getByRole('log')).toContainText('First reply.');
  await expect(active).toContainText('History script v1 / History script v1');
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

test('an engineer saves each private change without altering a pinned deployment', async ({
  page,
}) => {
  const { root, playground, pair } = await channels(page, 'Edit script');
  const live = await page.request.post('/api' + root + '/deployments', {
    data: { ...pair, name: 'Original', channel: 'chat', confirmed: true, enabled: true },
  });
  expect(live.ok()).toBe(true);
  await page.goto(playground);
  for (const [side, label, amount] of [
    ['Model', 'Max output tokens', '500'],
    ['Harness', 'Step budget', '12'],
  ] as const) {
    await page
      .locator('summary')
      .filter({ hasText: side + ' settings' })
      .click();
    await page.getByLabel(label, { exact: true }).fill(amount);
    await button(page, 'Save ' + side.toLowerCase() + ' version').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Change note').fill('Reduce calls');
    await dialog.getByRole('button', { name: 'Save version', exact: true }).click();
    await expect(page.getByLabel(side + ' config version').locator('option:checked')).toContainText(
      'Edit script · v2',
    );
  }
  // Start again from v1 after saving v2. The library must show v1 as the source of v3.
  await page.getByLabel('Harness config version').selectOption(pair.harnessConfigVersionId);
  await page.getByLabel('Step budget', { exact: true }).fill('17');
  await button(page, 'Save harness version').click();
  const save = page.getByRole('dialog');
  await expect(save).toContainText('The latest version is v2');
  await save.getByLabel('Change note').fill('Try seventeen steps from the original');
  await save.getByRole('button', { name: 'Save version', exact: true }).click();
  await expect(saved(page).locator('option:checked')).toContainText('Edit script · v3');
  await link(page, 'Deploy to API').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Model config version').locator('option:checked')).toContainText(
    'Edit script · v2',
  );
  await expect(dialog.getByLabel('Harness config version').locator('option:checked')).toContainText(
    'Edit script · v3',
  );
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.goto(root + '/chat-deployments');
  await expect(page.getByRole('row').filter({ hasText: 'Original' })).toContainText(
    'Edit script v1 / Edit script v1',
  );
  await page.goto(root + '/harness-configs');
  await page.getByRole('link', { name: 'Edit script', exact: true }).click();
  await expect(page.getByText('Based on', { exact: true }).locator('+ dd')).toHaveText('Version 1');
});
