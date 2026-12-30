import { manifests } from '../compose.js';
import { expect, test } from '@playwright/test';
import { z } from 'zod';
import { signIn } from '../sign-in.js';

test('an admin tests the proxy link and registers a model for a config', async ({ page }) => {
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Models' }).click();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Proxy link').click();
  await expect(page.getByLabel('Proxy key')).toHaveValue('');
  await expect(page.getByLabel('Concurrent requests')).toHaveAttribute('placeholder', '4');
  await expect(page.getByLabel('Proxy timeout (seconds)')).toHaveAttribute('placeholder', '1800');
  await page.getByLabel('Concurrent requests').fill('2');
  await page.getByLabel('Proxy timeout (seconds)').fill('600');
  await button('Save link').click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await button('Proxy link').click();
  await expect(page.getByLabel('Concurrent requests')).toHaveValue('2');
  await expect(page.getByLabel('Proxy timeout (seconds)')).toHaveValue('600');
  await page.getByLabel('Concurrent requests').clear();
  await page.getByLabel('Proxy timeout (seconds)').clear();
  await button('Save link').click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await button('Proxy link').click();
  await expect(page.getByLabel('Concurrent requests')).toHaveValue('');
  await button('Test link').click();
  await expect(page.getByRole('dialog')).toContainText('Connected to the proxy link.');
  for (const [result, message] of [
    ['wrong_address', 'Check the address.'],
    ['key_refused', 'Key refused.'],
    ['no_models', 'No models found.'],
  ] as const) {
    await page.route(
      '**/api/proxy-link/test',
      (route) => route.fulfill({ json: { result, message, modelCount: 0 } }),
      { times: 1 },
    );
    await button('Test link').click();
    await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(message);
  }
  await page.route(
    '**/api/proxy-link',
    (route) => route.fulfill({ status: 409, json: { message: 'Trials are running.' } }),
    { times: 1 },
  );
  await button('Save link').click();
  await expect(button('Confirm change')).toBeVisible();
  await button('Cancel').click();
  await button('Sync models').click();
  const row = page.getByRole('row').filter({ hasText: 'acme-large-2' });
  await expect(row).toContainText(/unknown/i);
  await expect(page.getByText(/Last synced/)).not.toContainText('never');
  await expect(row.getByRole('link', { name: 'Register' })).toBeVisible();
  const dated = await page.getByText(/Last synced/).innerText();
  await page.route(
    '**/api/model-entries/sync',
    (route) =>
      route.fulfill({
        status: 502,
        json: { message: 'Could not read the proxy link. The previous list is unchanged.' },
      }),
    { times: 1 },
  );
  await button('Sync models').click();
  await expect(page.getByRole('alert')).toContainText('previous list is unchanged');
  await expect(page.getByText(/Last synced/)).toHaveText(dated);
  await row.getByRole('link', { name: 'Register' }).click();
  const json = page.getByRole('textbox', { name: 'Capability JSON' });
  await expect(json).toHaveValue(/docs\.litellm\.ai/);
  await expect(page.getByLabel('Context window', { exact: true })).toHaveValue('8192');
  await expect(button('Approve')).toBeDisabled();
  await button('Draft from web').click();
  await page.getByLabel(/Documentation pages/).fill('http://example.test');
  await button('Create web draft').click();
  await expect(page.getByRole('alert')).toContainText('HTTPS');
  await page.route(
    '**/api/model-entries/*/web-drafts',
    (route) => route.fulfill({ status: 502, json: { message: 'The gateway did not answer.' } }),
    { times: 1 },
  );
  await page.getByLabel(/Documentation pages/).fill('https://example.test/model');
  await button('Create web draft').click();
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText(
    'The gateway did not answer.',
  );
  await button('Cancel').click();
  const original = await json.inputValue();
  await json.fill('{"kind":,}');
  await page.getByLabel('Reason', { exact: true }).fill('Register proxy settings');
  await page.getByLabel('Max output tokens', { exact: true }).fill('2.5');
  await button('Save version').click();
  await expect(page.getByText(/positive whole number/)).toBeVisible();
  await page.getByLabel('Max output tokens', { exact: true }).fill('1024');
  await button('Save version').click();
  await expect(page.getByRole('alert')).toContainText('position');
  await json.fill(original);
  await page.getByLabel(/Input price/).fill('2');
  await page.getByLabel('Price date').fill('2026-12-27');
  await button('Save version').click();
  await expect(page.getByText('Register proxy settings')).toBeVisible();
  const limit = page.getByRole('row').filter({ hasText: /Max output tokens/i });
  await expect(limit).toContainText('1,024 tokens');
  await expect(limit).toContainText('Model entry');
  await button('Approve').click();
  await expect(page.getByText('Model approved.')).toBeVisible();
  await page.getByLabel('Reason', { exact: true }).fill('Revised limits');
  await page.getByLabel('Max output tokens', { exact: true }).fill('2048');
  await button('Save version').click();
  await expect(page.getByText('Revised limits')).toBeVisible();
  await page.getByText('Register proxy settings').click();
  await button('Restore version 2').click();
  await page.getByLabel('Reason for restoring').fill('Return to original limit');
  await button('Restore as new version').click();
  await expect(page.getByText(/Version 4 ·/)).toBeVisible();
  await expect(page.getByLabel('Max output tokens', { exact: true })).toHaveValue('1024');
  const probes = page.getByRole('region', { name: 'Capability test' });
  await page.getByRole('button', { name: /Run .* test calls .*cost unknown/ }).click();
  const billed = page.getByLabel('Project charged for the test');
  await expect(billed).toContainText('Sample project');
  await expect(billed).not.toContainText('Demo recorded');
  await button('Run test').click();
  await expect(probes.getByRole('row').filter({ hasText: 'Tool calls' })).toContainText(
    'Contradicted',
  );
  await expect(probes).toContainText('Not supported');
  await expect(page.getByText(/Version 5 ·/)).toHaveCount(0);
  await probes.getByRole('checkbox', { name: 'Thinking effort' }).check();
  await button('Approve corrections').click();
  await expect(page.getByText(/Version 5 ·/)).toBeVisible();
  await expect(probes.getByRole('button', { name: 'Approve corrections' })).toBeHidden();
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Models' }).click();
  for (const job of ['Judge', 'AI reviewer', 'Default model']) {
    const select = page.getByLabel(job, { exact: true });
    await select.selectOption({ label: 'acme-large-2' });
    if (job === 'Judge') {
      await expect(button('Change judge')).toBeDisabled();
      await page.getByLabel('Reason', { exact: true }).fill('Compare another judge');
      await button('Change judge').click();
    }
    await expect(select.locator('option:checked')).toHaveText('acme-large-2');
  }
  await page.getByRole('link', { name: 'gpt-6-luna', exact: true }).click();
  await button('Disable').click();
  await expect(page.getByRole('dialog')).toContainText('House model');
  await button('Cancel').click();
  await nav.getByRole('link', { name: 'Model Configs' }).click();
  await page.getByRole('link', { name: 'New model config' }).click();
  const model = page.getByLabel('Model entry', { exact: true });
  await model.selectOption({ label: 'acme-large-2' });
  await expect(model.locator('option:checked')).toHaveText('acme-large-2');
  await expect(page.getByLabel('Model entry version').locator('option:checked')).toHaveText(
    'Version 5 · Current',
  );
});

test('an admin edits the capability map and reinstalls an unused harness build', async ({
  page,
}) => {
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Harness adapters' }).click();
  const map = page.getByRole('table').first();
  await expect(map.getByRole('columnheader')).toHaveCount(manifests().length + 1);
  await expect(map.getByText('Not available').first()).toBeVisible();
  const skills = map.getByRole('row', { name: /^Skills / });
  await expect(skills).toContainText('Harness and selected skills');
  await expect(skills).toContainText('Selected skills only');
  await expect(skills).not.toContainText(/profile/i);
  const header = map.getByRole('columnheader').nth(1);
  await header.getByRole('button', { name: 'Edit JSON' }).click();
  const dialog = page.getByRole('dialog');
  const json = dialog.getByLabel('Capability JSON');
  const before = await json.inputValue();
  const { label } = z.object({ label: z.string() }).parse(JSON.parse(before));
  await expect(dialog).toContainText('Capability map, ' + label + ' v1');
  await json.fill('{');
  await dialog.getByLabel('Reason').fill('Document the supported settings');
  await dialog.getByRole('button', { name: 'Save version' }).click();
  await expect(dialog.getByRole('alert')).toContainText('position');
  await json.fill(before.replace(/^{/, '{"note":"Settings reviewed",'));
  await dialog.getByRole('button', { name: 'Save version' }).click();
  await expect(header).toContainText('v2');
  await header.getByRole('button', { name: 'History' }).click();
  await dialog.getByText(/Version 2 · Mara/).click();
  await expect(dialog).toContainText('Document the supported settings');
  await expect(dialog).toContainText('Version 1 · Platform');
  await dialog.getByRole('button', { name: 'Close' }).click();
  const row = page.getByRole('row');
  await expect(
    row.filter({ hasText: 'House harness' }).getByRole('button', { name: 'Remove' }).first(),
  ).toBeDisabled();
  await expect(row.filter({ hasText: 'House harness' }).first()).toContainText('Sample project');
  const unused = row.filter({ hasText: 'Not in use' }).first();
  const version = await unused.getByRole('cell').first().innerText();
  await unused.getByRole('button', { name: 'Remove' }).click();
  await expect(dialog).toContainText(version);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await unused.getByRole('button', { name: 'Remove' }).click();
  await dialog.getByRole('button', { name: 'Remove version' }).click();
  await expect(page.getByText(/removed. Use Install version/)).toBeVisible();
  await expect(row.filter({ hasText: 'Not in use' }).filter({ hasText: version })).toHaveCount(0);
  await page.getByRole('button', { name: 'Install version' }).click();
  await expect(dialog).toContainText('harness folder and restart');
  await dialog.getByRole('button', { name: 'Install', exact: true }).click();
  await expect(row.filter({ hasText: version }).first()).toContainText('checks');
  await expect(page.getByText('Version installed.')).toBeVisible();
  // The next action takes the message of the last one away.
  await page.getByRole('button', { name: 'History' }).first().click();
  await expect(page.getByText('Version installed.')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('link', { name: 'Experiment limits' }).click();
  await expect(page.getByRole('heading', { name: 'Experiment limits' })).toBeVisible();
});

test('an engineer can inspect models and adapters without editing them', async ({ page }) => {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Models' }).click();
  await expect(page.getByLabel('Judge', { exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: /Proxy link|Add model|Sync models/ })).toHaveCount(
    0,
  );
  await page.getByRole('link', { name: 'gpt-6-luna' }).click();
  await expect(page.getByRole('textbox', { name: 'Capability JSON' })).not.toBeEditable();
  await expect(page.getByRole('button', { name: /Approve|Disable|Save version/ })).toHaveCount(0);
  await page.getByRole('link', { name: 'Harness adapters' }).click();
  await expect(page.getByRole('heading', { name: 'Installed versions' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Install version|Edit JSON|Remove/ })).toHaveCount(
    0,
  );
});

test('an unavailable model entry keeps the title and Models link', async ({ page }) => {
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Models', exact: true }).click();
  await page.route('**/api/model-entries/*', (route) => route.fulfill({ status: 500, json: {} }));
  await page.getByRole('link', { name: 'gpt-6-luna', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Model entry' })).toBeVisible();
  await expect(
    page.getByRole('main').getByRole('link', { name: 'Models', exact: true }),
  ).toBeVisible();
});
