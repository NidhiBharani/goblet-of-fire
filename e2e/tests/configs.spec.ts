import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';

test('an engineer builds a profile, compares config versions and plans with both', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  const link = (name: string) => page.getByRole('link', { name, exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  await link('Agent profiles').click();
  await button('New profile').click();
  await field('Profile name').fill('Returns');
  await field('Profile template').selectOption({ label: 'Focused business' });
  await expect(field('System instructions')).not.toHaveValue('');
  await field('System instructions').fill('Help with returns');
  await field('Seed memory').fill('a'.repeat(2201));
  await expect(page.getByText(/Over the 2200 character limit/).first()).toBeVisible();
  await expect(page.getByText('Not supported', { exact: true }).first()).toBeVisible();
  await field('Seed memory').fill('Returns are free');
  await field('Change note').fill('Add the policy');
  const upload = (folder: string) =>
    field('Upload skill folder').setInputFiles(
      fileURLToPath(new URL('../fixtures/' + folder, import.meta.url)),
    );
  await upload('invalid-skill');
  await expect(page.getByText(/Include SKILL.md/)).toBeVisible();
  await upload('return-policy');
  await expect(page.getByRole('row', { name: /return-policy/ })).toContainText('Ready');
  await button('Save profile version').click();
  await expect(page.getByRole('heading', { name: 'Returns · Version 1' })).toBeVisible();
  await field('Seed memory').fill('Keep the receipt');
  await field('Change note').fill('Update memory');
  await button('Save profile version').click();
  await expect(page.getByRole('heading', { name: 'Returns · Version 2' })).toBeVisible();
  await field('Agent name').fill('Returns clerk');
  await field('Agent profile').selectOption({ label: 'Returns' });
  await button('Add agent').click();
  await expect(page.getByRole('row', { name: /Returns clerk/ })).toContainText('10 main tasks');
  await link('Use in config').click();
  const select = (name: string) => page.getByRole('combobox', { name, exact: true });
  const step = page.getByRole('spinbutton', { name: 'Step budget' });
  await page.getByRole('textbox', { name: 'Config name' }).fill('Returns policy');
  await expect(select('Behaviour profile').locator('option:checked')).toHaveText('Returns v2');
  await expect(select('Memory')).toHaveValue('on_from_seed');
  const build = select('Harness version');
  const version = await build.inputValue();
  await build.selectOption({ index: 0 });
  await expect(
    page.getByText(/change in supported settings|Supported settings changed/),
  ).toBeVisible();
  await build.selectOption(version);
  const harness = select('Harness');
  const original = await harness.inputValue();
  await harness.selectOption({ index: 1 });
  await expect(
    page.getByRole('group', { name: 'Memory', exact: true }).getByRole('textbox'),
  ).toBeDisabled();
  await harness.selectOption(original);
  await expect(select('Memory')).toHaveValue('on_from_seed');
  await select('Memory').selectOption('shared');
  await expect(page.getByText(/Shared memory · No verdict/)).toBeVisible();
  await select('Memory').selectOption('on_from_seed');
  await expect(button('Save version')).toBeDisabled();
  await field('Change note').fill('Check the policy');
  await page.route(
    '**/api/projects/*/configs',
    (route) =>
      route.fulfill({
        status: 400,
        json: {
          message: 'Limit changed',
          refusals: [{ setting: 'stepBudget', reason: 'New limit', instead: 'Use 25 steps.' }],
        },
      }),
    { times: 1 },
  );
  await button('Save version').click();
  await expect(page.getByRole('group', { name: 'Step budget' })).toContainText('Use 25 steps.');
  await step.fill('25');
  await button('Save version').click();
  await link('New version').click();
  await expect(page.getByText(/needs its own runs/)).toBeVisible();
  await step.fill('15');
  await expect(page.getByText('One difference')).toBeVisible();
  await select('Memory').selectOption('off');
  await expect(page.getByText(/cause cannot be isolated/)).toBeVisible();
  await select('Memory').selectOption('on_from_seed');
  await button('Save draft').click();
  await expect(page.getByText('Private draft saved')).toBeVisible();
  await page.reload();
  await button('Resume draft').click();
  await expect(step).toHaveValue('15');
  await field('Change note').fill('Reduce steps');
  await button('Save version').click();
  await link('Versions').click();
  const history = page.getByRole('row', { name: /Version 2.*Reduce steps/ });
  await expect(history).toContainText('From version 1');
  await expect(history).toContainText('Never tested');
  await button('Model').click();
  await select('Author').selectOption({ index: 1 });
  await expect(page.getByText('No matching versions')).toBeVisible();
  await button('Clear filters').click();
  const comparison = page.locator('section').filter({ hasText: 'Compare versions' });
  await expect(comparison.getByRole('row', { name: /Step budget/ })).toContainText(/25.*15/);
  await expect(comparison.getByRole('row')).toHaveCount(2);
  await history.getByRole('link', { name: 'Use as base' }).click();
  await step.fill('10');
  await field('Change note').fill('Review a concurrent version');
  const root = new URL(page.url()).pathname.split('/configs/')[0];
  const response = await page.request.get('/api' + (root ?? '') + '/config-versions');
  const rows: unknown = await response.json();
  if (!Array.isArray(rows)) throw new Error('Expected config versions');
  const v: unknown = rows.find(
    (row: unknown) =>
      !!row && typeof row === 'object' && 'name' in row && row.name === 'Returns policy',
  );
  if (
    !v ||
    typeof v !== 'object' ||
    !('configId' in v) ||
    typeof v.configId !== 'string' ||
    !('versionId' in v) ||
    !('harnessBuildId' in v) ||
    !('modelEntryId' in v) ||
    !('settings' in v) ||
    !v.settings ||
    typeof v.settings !== 'object'
  )
    throw new Error('Missing config');
  expect(
    (
      await page.request.post('/api' + (root ?? '') + '/configs/' + v.configId + '/versions', {
        data: {
          configVersionId: v.versionId,
          harnessBuildId: v.harnessBuildId,
          modelEntryId: v.modelEntryId,
          settings: { ...v.settings, stepBudget: 12 },
          reason: 'Concurrent edit',
        },
      })
    ).ok(),
  ).toBe(true);
  await button('Save version').click();
  await expect(page.getByText(/Step budget · 15 → 12/)).toBeVisible();
  await button('Confirm new version').click();
  await link('Versions').click();
  await select('Version').selectOption({ label: 'Version 1' });
  await select('Compare with').selectOption({ label: 'Version 2' });
  await field('Experiment name').fill('Returns comparison');
  await button('Plan experiment').click();
  await expect(select('Baseline').locator('option:checked')).toHaveText(
    'Returns policy, version 1',
  );
  await expect(select('Config version').locator('option:checked')).toHaveText(
    'Returns policy, version 2',
  );
  await link('Settings').click();
  await expect(select('Memory, Baseline')).toHaveValue('on_from_seed');
  await expect(select('Behaviour profile, Baseline').locator('option:checked')).toHaveText(
    'Returns v2',
  );
});

test('coverage selects versions in baseline order', async ({ page }) => {
  await signIn(page, 'engineer');
  await expect(page.getByRole('heading', { name: 'Coverage matrix' })).toBeVisible();
  const matrix = page.locator('section').filter({ hasText: 'Coverage matrix' });
  await expect(matrix).toContainText(/Tested|Untested/);
  const versions = matrix.getByRole('checkbox');
  await versions.nth(1).check();
  await versions.first().check();
  await page.getByLabel('Experiment name').fill('Coverage selection');
  await page.getByRole('button', { name: 'Plan experiment' }).click();
  await expect(
    page.getByLabel('Baseline', { exact: true }).locator('option:checked'),
  ).not.toHaveText('None chosen');
  await expect(page.getByLabel('Config version', { exact: true })).toHaveCount(1);
});

test('before starting a draft the engineer sees the retired model and forced changes', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'House config' }).click();
  await page.route('**/config-coverage?*', async (route) => {
    const response = await route.fetch();
    const data: unknown = await response.json();
    if (!data || typeof data !== 'object' || !('versions' in data) || !Array.isArray(data.versions))
      throw new Error('Missing versions');
    const versions = data.versions.map((v: unknown) =>
      v && typeof v === 'object' ? { ...v, modelState: 'retired' } : v,
    );
    await route.fulfill({ response, json: { ...data, versions } });
  });
  await page.getByRole('link', { name: 'Versions' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'Use as base' }).first()).toContainText(
    'deepseek-v4-pro is retired',
  );
  await page.getByRole('link', { name: 'Configs', exact: true }).first().click();
  await page.getByRole('link', { name: 'New config' }).click();
  const harness = page.getByRole('combobox', { name: 'Harness', exact: true });
  await page.getByRole('combobox', { name: 'Memory', exact: true }).selectOption('on');
  await page.getByRole('textbox', { name: 'Config name' }).fill('Forced memory');
  await page.getByLabel('Change note').fill('Test memory support');
  await page.getByRole('button', { name: 'Save version' }).click();
  await page.getByRole('link', { name: 'New version' }).click();
  await harness.selectOption({ index: 1 });
  await expect(page.getByText(/Forced ·/)).toBeVisible();
});
