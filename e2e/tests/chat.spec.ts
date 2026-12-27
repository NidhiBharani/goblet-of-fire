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
  await page.goto(path);
  const address = page.locator('code.mono');
  await expect(address).toContainText('/v1/agents/shop-assistant/chat');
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
    const row = page.getByRole('row').filter({ hasText: name });
    await row.getByRole('button', { name: 'Revoke' }).click();
    await expect(row).toContainText('Revoked');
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
