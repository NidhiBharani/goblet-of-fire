import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';

test('an engineer builds a profile, compares config versions and plans with both', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Configs', exact: true }).click();
  const link = (name: string) => page.getByRole('link', { name, exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  await link('Agent profiles').click();
  await button('New profile').click();
  await field('Profile name').fill('Returns');
  await field('Profile template').selectOption({ label: 'Focused business' });
  await expect(field('System instructions')).not.toHaveValue('');
  await field('System instructions').fill('Help with returns');
  await field('Preloaded memory').fill('a'.repeat(2201));
  await expect(page.getByText(/Over the 2,200 character limit/).first()).toBeVisible();
  await expect(page.getByRole('row', { name: /^OpenCode/ })).toContainText('No');
  await field('Preloaded memory').fill('Returns are free');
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
  await field('Preloaded memory').fill('Keep the receipt');
  await field('Change note').fill('Update memory');
  await button('Save profile version').click();
  await expect(page.getByRole('heading', { name: 'Returns · Version 2' })).toBeVisible();
  const profileHistory = page.getByRole('region', { name: 'Version history' });
  await expect(profileHistory).toContainText(
    /Version 2\s*Update memory\s*Engineer, .*Used by no config/,
  );
  await field('Agent name').fill('Returns clerk');
  await field('Agent profile').selectOption({ label: 'Returns' });
  await button('Add agent').click();
  await expect(page.getByRole('row', { name: /Returns clerk/ })).toContainText('10 main tasks');
  await link('Use in config').click();
  const select = (name: string) => page.getByRole('combobox', { name, exact: true });
  const step = page.getByRole('spinbutton', { name: 'Step budget' });
  await page.getByRole('textbox', { name: 'Config name' }).fill('Returns policy');
  await expect(select('Behaviour profile').locator('option:checked')).toHaveText('Returns v2');
  /** One of the cards of a choice, such as a harness or a memory mode. */
  const card = (group: string, name: string | RegExp) =>
    page.getByRole('group', { name: group, exact: true }).getByRole('button', { name });
  const fromSeed = card('Memory', /^On, from seed/);
  await expect(fromSeed).toHaveAttribute('aria-pressed', 'true');
  // The newest build is chosen, and the oldest is last.
  await card('Harness version', /Previous/)
    .last()
    .click();
  await expect(
    page.getByText(/change in supported settings|Supported settings changed/),
  ).toBeVisible();
  await card('Harness version', /Latest/).click();
  await card('Harness', 'OpenCode').click();
  await expect(fromSeed).toBeDisabled();
  await card('Harness', 'Hermes').click();
  await expect(fromSeed).toHaveAttribute('aria-pressed', 'true');
  await card('Memory', /^Shared/).click();
  await expect(page.getByText(/Shared memory gets no verdict/)).toBeVisible();
  await fromSeed.click();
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
  await expect(step).toHaveAccessibleDescription('New limit Use 25 steps.');
  await step.fill('25');
  await button('Save version').click();
  await link('New version').click();
  await expect(page.getByText(/needs its own runs/)).toBeVisible();
  await step.fill('15');
  await expect(page.getByText('1 change: the cause is isolated')).toBeVisible();
  await card('Memory', /^Off/).click();
  await expect(page.getByText(/cause cannot be isolated/)).toBeVisible();
  await fromSeed.click();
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
  const configHistory = page.url();
  await link('Agent profiles').click();
  await page.getByRole('button', { name: /^Returns Version 2/ }).click();
  await expect(profileHistory).toContainText(/Update memory.*Used by 1 config.*Add the policy/);
  await page.goto(configHistory);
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
          settings: {
            ...v.settings,
            stepBudget: 12,
            memoryMode: 'off',
            profiles: { mode: 'each_agents_own', versions: [] },
          },
          reason: 'Concurrent edit',
        },
      })
    ).ok(),
  ).toBe(true);
  await button('Save version').click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Step budget' })).toContainText(
    /15.*12/,
  );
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

  // The trail names the profiles that a version changed, before and after.
  await page.goto((root ?? '') + '/history');
  const changed = page.getByRole('row').filter({ hasText: 'Reason: Concurrent edit' });
  await expect(changed).toContainText(
    /Behaviour profile\s*Before: Returns v2\s*→\s*After: Each agent’s own/,
  );
  await expect(changed).toContainText(/Step budget\s*Before: 15\s*→\s*After: 12/);
  await expect(changed).not.toContainText('profileVersionId');
});

test('coverage selects versions in baseline order', async ({ page }) => {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Configs', exact: true }).click();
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
  await page.getByRole('link', { name: 'Configs', exact: true }).click();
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
  const card = (group: string, name: string | RegExp) =>
    page.getByRole('group', { name: group, exact: true }).getByRole('button', { name });
  await card('Memory', /^On Kept/).click();
  await page.getByRole('textbox', { name: 'Config name' }).fill('Forced memory');
  await page.getByLabel('Change note').fill('Test memory support');
  await page.getByRole('button', { name: 'Save version' }).click();
  await page.getByRole('link', { name: 'New version' }).click();
  await card('Harness', 'OpenCode').click();
  await expect(page.getByText(/^Forced\./)).toBeVisible();
});
