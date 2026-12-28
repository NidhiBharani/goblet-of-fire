import { withoutMemory, primary } from '../adapter-fixtures.js';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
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
  await field('Profile harness').selectOption('hermes');
  await field('Profile template').selectOption({ label: 'Focused business' });
  await expect(field('System instructions')).not.toHaveValue('');
  await field('System instructions').fill('Help with returns');
  await field('Preloaded memory').fill('a'.repeat(2201));
  await expect(page.getByText(/Over the 2,200 character limit/).first()).toBeVisible();
  await expect(page.getByRole('row', { name: new RegExp('^' + withoutMemory) })).toHaveCount(0);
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
  // The editor waits for the profiles as they are now, however slowly they are read.
  await page.route('**/config-coverage?*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  });
  await link('Use in config').click();
  const select = (name: string) => page.getByRole('combobox', { name, exact: true });
  const step = page.getByRole('spinbutton', { name: 'Step budget' });
  await page.getByRole('textbox', { name: 'Config name' }).fill('Returns policy');
  await expect(select('Agent profile').locator('option:checked')).toHaveText('Returns v2');
  await page.unroute('**/config-coverage?*');
  /** One of the cards of a choice, such as a harness or a memory mode. */
  const card = (group: string, name: string | RegExp) =>
    page.getByRole('group', { name: group, exact: true }).getByRole('button', { name });
  const fromSeed = card('Memory', /^On, from seed/);
  await expect(fromSeed).toHaveAttribute('aria-pressed', 'true');
  // The newest build is chosen, and the oldest is last.
  await expect(card('Harness version', /^1\.1\.1 Latest/)).toHaveAttribute('aria-pressed', 'true');
  await card('Harness version', /Previous/)
    .last()
    .click();
  await expect(
    page.getByText(/change in supported settings|Supported settings changed/),
  ).toBeVisible();
  await card('Harness version', /Latest/).click();
  await card('Harness', withoutMemory).click();
  await expect(fromSeed).toBeDisabled();
  await expect(select('Agent profile').locator('option:checked')).toHaveText('Returns v2');
  await expect(page.getByText(/This profile belongs to hermes/)).toBeVisible();
  await expect(button('Save version')).toBeDisabled();
  await card('Harness', primary).click();
  await expect(fromSeed).toHaveAttribute('aria-pressed', 'true');
  await card('Memory', /^Shared/).click();
  await expect(page.getByText(/Shared memory gets no verdict/)).toBeVisible();
  await fromSeed.click();
  await expect(button('Save version')).toBeDisabled();
  await expect(page.getByText('Needs a change note')).toBeVisible();
  await field('Change note').fill('Check the policy');
  // A mistake shows at its field, and never as a setting that something else forces.
  await step.fill('0');
  await expect(step).toHaveAccessibleDescription(/Step budget must be above zero/);
  await expect(page.getByText(/^Forced\./)).toHaveCount(0);
  await expect(button('Save version')).toBeDisabled();
  await step.fill('30');
  const tokens = page.getByRole('spinbutton', { name: 'Token budget' });
  await tokens.fill('9000000');
  await expect(tokens).toHaveAccessibleDescription(/Use at most 500,000/);
  await tokens.fill('200000');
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
            profiles: { mode: 'none' },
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
  await expect(select('Baseline').locator('option:checked')).toHaveText('Returns policy v1');
  await expect(select('Config version').locator('option:checked')).toHaveText('Returns policy v2');
  await link('Settings').click();
  await expect(select('Memory, Baseline')).toHaveValue('on_from_seed');
  await expect(select('Agent profile, Baseline').locator('option:checked')).toHaveText(
    'Returns v2',
  );

  // The trail names the profiles that a version changed, before and after.
  await page.goto((root ?? '') + '/history');
  const changed = page.getByRole('row').filter({ hasText: 'Reason: Concurrent edit' });
  await expect(changed).toContainText(/Agent profile\s*Before: Returns v2\s*→\s*After: No profile/);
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
  await card('Harness', withoutMemory).click();
  await expect(page.getByText(/^Forced\./)).toBeVisible();
});

test('the form of a config counts the profile versions that saving it locks', async ({ page }) => {
  await signIn(page, 'admin');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  // Keep revisions of the starter profile separate from other journeys.
  const made = await page.request.post('/api/projects', { data: { name: 'Own profiles' } });
  const project: unknown = await made.json();
  if (!project || typeof project !== 'object' || !('id' in project))
    throw new Error('Missing project');
  const root = '/projects/' + String(project.id);
  const link = (name: string) => page.getByRole('link', { name, exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const memory = (name: string | RegExp) =>
    page.getByRole('group', { name: 'Memory', exact: true }).getByRole('button', { name });
  const changes = page.getByRole('region', { name: 'Changes from baseline' });
  try {
    await page.goto(root + '/configs/new');
    await field('Config name').fill('One thing');
    await expect(field('Agent profile').locator('option:checked')).toHaveText('No profile');
    await expect(
      page.getByText('Use the harness without added instructions, skills or seed memory.'),
    ).toBeVisible();
    await field('Agent profile').selectOption({ label: 'Coding v1' });
    await memory(/^On Kept/).click();
    await field('Change note').fill('Start');
    await button('Save version').click();
    await link('New version').click();
    await expect(changes).toContainText('No changes');
    await page.goto(root + '/configs/new');
    await field('Agent profile').selectOption({ label: 'Coding v1' });
    await memory(/^On Kept/).click();
    await expect(changes).toContainText('No changes');
    await memory(/^Off/).click();
    await expect(changes).toContainText('1 change: the cause is isolated');
    await expect(changes.getByRole('row')).toHaveCount(2);

    // A revision only affects the config once explicitly selected.
    await link('Agent profiles').click();
    await page.getByRole('button', { name: /^Coding Version 1/ }).click();
    await field('Change note').fill('Second version');
    await button('Save profile version').click();
    await expect(page.getByRole('heading', { name: 'Coding · Version 2' })).toBeVisible();
    await link('Configs').click();
    await link('One thing').click();
    await link('New version').click();
    await expect(changes).toContainText('No changes');
    await page.getByRole('spinbutton', { name: 'Step budget' }).fill('25');
    await expect(changes).toContainText('1 change: the cause is isolated');
    await expect(field('Agent profile').locator('option:checked')).toHaveText('Coding v1');
    await field('Agent profile').selectOption({ label: 'Coding v2' });
    const profiles = changes.getByRole('row', { name: /Agent profile/ });
    await expect(profiles).toContainText(/Coding v1.*Coding v2/);
    await expect(changes).toContainText('2 changes: the cause cannot be isolated');
    await field('Change note').fill('Fewer steps');
    await button('Save version').click();
    await link('Versions').click();
    const second = page.getByRole('row', { name: /Version 2.*Fewer steps/ });
    await expect(second).toContainText(/Step budget.*Agent profile/);

    // A budget change leaves the chosen profile in place.
    await field('Experiment name').fill('Planned change');
    await button('Plan experiment').click();
    await page
      .getByRole('navigation', { name: 'Experiment' })
      .getByRole('link', { name: 'Settings' })
      .click();
    const compared = page.getByRole('row', { name: 'Changed from baseline' }).getByRole('cell');
    await expect(compared.last()).toContainText('Step budget, agent profile');
    await field('Step budget, Baseline').fill('25');
    await expect(compared.last()).toContainText('Agent profile');
    await field('Agent profile, Baseline').selectOption({ label: 'Coding v2' });
    await expect(compared.last()).toContainText('Matches the baseline');
  } finally {
    await page.request.post('/api' + root + '/archive');
  }
});

test('two people who edit one profile see each other’s version, and an earlier one comes back', async ({
  page,
  browser,
}) => {
  const other = await browser.newPage({ baseURL: process.env['PLATFORM_URL'] ?? '' });
  const button = (on: Page, name: string) => on.getByRole('button', { name, exact: true });
  const field = (on: Page, name: string) => on.getByLabel(name, { exact: true });
  const heading = (on: Page, number: number) =>
    on.getByRole('heading', { name: `Night shift · Version ${String(number)}` });
  const conflict = other.getByRole('region', { name: 'Version differences' });
  const saveAs = async (on: Page, text: string, note: string) => {
    await field(on, 'System instructions').fill(text);
    await field(on, 'Change note').fill(note);
    await button(on, 'Save profile version').click();
  };
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Agent profiles', exact: true }).click();
  await button(page, 'New profile').click();
  await field(page, 'Profile name').fill('Night shift');
  await field(page, 'Profile harness').selectOption('hermes');
  await field(page, 'Preloaded memory').fill('The desk opens at nine');
  await saveAs(page, 'Answer at night', 'Start');
  await expect(heading(page, 1)).toBeVisible();

  await signIn(other, 'admin');
  await other.getByRole('link', { name: 'Agent profiles', exact: true }).click();
  await other.getByRole('button', { name: /^Night shift Version 1/ }).click();
  await saveAs(page, 'Engineer text', 'Engineer edit');
  await expect(heading(page, 2)).toBeVisible();
  await saveAs(other, 'Admin text', 'Admin edit');
  await expect(conflict).toContainText('Night shift version 2 was saved since this one began');
  await expect(conflict.getByRole('row', { name: /System instructions/ })).toContainText(
    /Engineer text.*Admin text/,
  );
  await expect(conflict.getByRole('row')).toHaveCount(2);

  // What was not saved stays as a private draft.
  await other.reload();
  await other.getByRole('button', { name: /^Night shift Version 2/ }).click();
  await button(other, 'Resume draft').click();
  await expect(field(other, 'System instructions')).toHaveValue('Admin text');
  await field(other, 'Change note').fill('Admin edit');
  await button(other, 'Save profile version').click();
  await button(other, 'Confirm new version').click();
  await expect(heading(other, 3)).toBeVisible();

  // The engineer opens the versions, compares two and goes back to the second.
  await page.reload();
  await page.getByRole('button', { name: /^Night shift Version 3/ }).click();
  await button(page, 'Open and compare').click();
  const versions = page.getByRole('dialog', { name: 'Night shift versions' });
  await versions.getByLabel('Version', { exact: true }).selectOption({ label: 'Version 2' });
  await expect(versions).toContainText('Engineer text');
  await versions.getByLabel('Compare with').selectOption({ label: 'Version 3' });
  await expect(versions.getByRole('row', { name: /System instructions/ })).toContainText(
    /Engineer text.*Admin text/,
  );
  await button(page, 'Restore version 2').click();
  await expect(field(page, 'System instructions')).toHaveValue('Engineer text');
  await field(page, 'Preloaded memory').fill('The desk opens at ten');
  await field(page, 'Change note').fill('Back to the second');
  await button(page, 'Save profile version').click();
  await expect(heading(page, 4)).toBeVisible();

  // Seed memory goes back as a version of its own.
  await button(page, 'Versions of the seed memory').click();
  const memories = page.getByRole('dialog', { name: 'Seed memory versions' });
  await memories.getByLabel('Version', { exact: true }).selectOption({ label: 'Version 1' });
  await button(page, 'Restore version 1').click();
  await expect(field(page, 'Preloaded memory')).toHaveValue('The desk opens at nine');
  await field(page, 'Change note').fill('Open at nine again');
  await button(page, 'Save profile version').click();
  await expect(heading(page, 5)).toBeVisible();
  await button(page, 'Versions of the seed memory').click();
  await expect(memories.getByLabel('Version', { exact: true }).locator('option')).toHaveText([
    'Version 3',
    'Version 2',
    'Version 1',
  ]);
  await button(page, 'Close').click();

  // A skill opens at its versions too.
  await field(page, 'Skill').selectOption({ label: 'monthly-report v1' });
  await button(page, 'Attach existing').click();
  await field(page, 'Change note').fill('Hold the report skill');
  await button(page, 'Save profile version').click();
  await expect(heading(page, 6)).toBeVisible();
  await button(page, 'Versions of monthly-report').click();
  const skill = page.getByRole('dialog', { name: 'monthly-report versions' });
  await expect(skill).toContainText('SKILL.md');
  await button(page, 'Close').click();
  await other.close();
});
