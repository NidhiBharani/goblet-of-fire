import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { signIn } from '../sign-in.js';
// Compare the saved snapshot, independent of unsaved edits in the same screen.
function valueOf(page: Page, label: string) {
  return page
    .locator('details.snapshot dt')
    .filter({ hasText: new RegExp('^' + label + '$') })
    .locator('+ dd');
}

async function freshProject(page: Page, name: string) {
  await signIn(page, 'admin');
  const result = await page.request.post('/api/projects', { data: { name } });
  const project: unknown = await result.json();
  if (
    !project ||
    typeof project !== 'object' ||
    !('id' in project) ||
    typeof project.id !== 'string'
  )
    throw new Error('Missing project');
  return '/projects/' + project.id;
}

function editor(page: Page) {
  return {
    field: (name: string) => page.getByLabel(name, { exact: true }),
    button: (name: string) => page.getByRole('button', { name, exact: true }),
    link: (name: string) => page.getByRole('link', { name, exact: true }),
    save: async (note: string) => {
      await page.getByLabel('Change note', { exact: true }).fill(note);
      await page.getByRole('button', { name: 'Save version', exact: true }).click();
    },
  };
}

test('retired authoring addresses return an admin to Setup', async ({ page }) => {
  await signIn(page, 'admin');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Model Configs' }).click();
  await expect(page).toHaveURL(/\/model-configs$/);
  const root = page.url().replace(/model-configs$/, '');
  for (const path of [
    'profiles',
    'configs',
    'configs/new',
    'configs/old',
    'configs/old/edit',
    'configs/old/versions',
    'agents/old/api',
  ]) {
    await page.goto(root + path);
    await expect(page).toHaveURL('/setup');
    await expect(page.getByRole('heading', { name: 'Setup', level: 1 })).toBeVisible();
  }
  await nav.getByRole('link', { name: 'Harness Configs' }).click();
  await expect(page.getByRole('link', { name: 'New harness config' })).toBeVisible();
});

test('a fresh project can pin a model entry, revise one setting and inspect both versions', async ({
  page,
}) => {
  const root = await freshProject(page, 'Model calls');
  const { field, link, save, button } = editor(page);
  try {
    await page.goto(root + '/model-configs');
    await link('New model config').click();
    await field('Model config name').fill('Quick reply');
    await field('Model entry').selectOption({ label: 'gpt-6-luna' });
    await expect(field('Model entry version').locator('option:checked')).toHaveText(/Version \d+/);
    await expect(field('Max output tokens')).toHaveValue('65536');
    await field('Thinking effort').selectOption({ label: 'No thinking' });
    await expect(field('Thinking effort')).toHaveValue('none');
    await field('Thinking effort').selectOption({ label: 'Model default' });
    await field('Max output tokens').fill('0');
    await expect(field('Max output tokens')).toHaveAccessibleDescription(/must be above zero/);
    await expect(button('Save version')).toBeDisabled();
    await field('Max output tokens').fill('512');
    await field('Proxy timeout (seconds)').fill('900');
    await save('Keep answers short');
    await expect(valueOf(page, 'Model')).toHaveText('gpt-6-luna');
    await expect(valueOf(page, 'Thinking effort')).toHaveText('Model default');
    await expect(valueOf(page, 'Temperature')).toHaveText('Model default');
    await expect(valueOf(page, 'Max output tokens')).toHaveText('512');
    await expect(field('Proxy timeout (seconds)')).toHaveValue('900');
    await field('Proxy timeout (seconds)').clear();
    await field('Max output tokens').fill('256');
    await button('Save draft').click();
    await expect(page.getByText('Private draft saved')).toBeVisible();
    await page.reload();
    await button('Resume draft').click();
    await expect(field('Max output tokens')).toHaveValue('256');
    await save('Shorter replies');
    await expect(valueOf(page, 'Proxy timeout \\(seconds\\)')).toHaveText('Proxy default');
    await expect(valueOf(page, 'Max output tokens')).toHaveText('256');
    await expect(
      page.getByRole('region', { name: 'Version history' }).getByRole('row', { name: /Version 2/ }),
    ).toContainText('Shorter replies');
    await link('Version 1').click();
    await expect(valueOf(page, 'Max output tokens')).toHaveText('512');
    await page.getByRole('main').getByRole('link', { name: 'Model Configs' }).click();
    await link('Quick reply').click();
    await expect(valueOf(page, 'Max output tokens')).toHaveText('256');
  } finally {
    await page.request.post('/api' + root + '/archive');
  }
});

test('a fresh harness has no added behaviour and can upgrade its build independently', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const root = await freshProject(page, 'Harness builds');
  const { field, button, link, save } = editor(page);
  try {
    await page.goto(root + '/harness-configs');
    await link('New harness config').click();
    await field('Harness config name').fill('Plain');
    await expect(field('Skill version')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await field('Harness build').selectOption({ label: 'Hermes Agent 1.1.0' });
    await field('Step budget').fill('0');
    await expect(field('Step budget')).toHaveAccessibleDescription(
      /Step budget must be above zero/,
    );
    await field('Step budget').fill('30');
    await field('Token budget').fill('9000000');
    await expect(field('Token budget')).toHaveAccessibleDescription(/Use at most 500,000/);
    await expect(button('Save version')).toBeDisabled();
    await field('Token budget').fill('200000');
    await save('Before the upgrade');
    await expect(valueOf(page, 'Harness version')).toHaveText('1.1.0');
    await expect(valueOf(page, 'Instructions')).toHaveText('None');
    await expect(valueOf(page, 'Skills')).toHaveText('None');
    await expect(valueOf(page, 'Memory')).toHaveText('Off');
    await expect(valueOf(page, 'Seed memory')).toHaveText('None');
    await expect(valueOf(page, 'Tools')).toContainText('Harness defaults');
    await field('Harness build').selectOption({ label: 'Hermes Agent 1.1.1' });
    await save('Test the latest build');
    await expect(valueOf(page, 'Harness version')).toHaveText('1.1.1');
    await link('Version 1').click();
    await expect(valueOf(page, 'Harness version')).toHaveText('1.1.0');
  } finally {
    await page.request.post('/api' + root + '/archive');
  }
});

test('an engineer uploads, revises and reuses pinned skills and seed memory inline', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  await expect(page).toHaveURL(/\/projects\/[^/]+\//);
  const root = new URL(page.url()).pathname.split('/').slice(0, 3).join('/');
  const { field, link, button, save } = editor(page);
  const upload = (name: string) =>
    field('Upload skill folder').setInputFiles(
      fileURLToPath(new URL('../fixtures/' + name, import.meta.url)),
    );
  await page.goto(root + '/harness-configs/new');
  await field('Harness config name').fill('Returns');
  await field('Harness build').selectOption({ label: 'Hermes Agent 1.1.1' });
  await field('System instructions').fill('Help with returns');
  await field('Files').check();
  await field('Skill mode').selectOption({ label: 'Selected skills only' });
  await button('New skill').click();
  await field('Resource change note').fill('Load policy');
  await upload('invalid-skill');
  await button('Save skill').click();
  await expect(page.getByText(/Include SKILL.md/)).toBeVisible();
  await upload('return-policy');
  await button('Save skill').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await field('Skill version').selectOption({ label: 'monthly-report v1' });
  await button('Add skill').click();
  await field('Memory').selectOption('shared');
  await expect(page.getByText(/no verdict/)).toBeVisible();
  await field('Memory').selectOption('on_from_seed');
  await expect(field('Seed memory')).toHaveAccessibleDescription(/Choose a seed/);
  await button('New seed memory').click();
  await field('Seed memory name').fill('Return rules');
  await field('Upload seed memory').setInputFiles({
    name: 'returns.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Returns are free.'),
  });
  await expect(field('Memory text')).toHaveValue('Returns are free.');
  await field('Resource change note').fill('Initial policy');
  await button('Save seed memory').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await save('Two skills and policy');
  await expect(valueOf(page, 'Skills')).toHaveText(/return-policy v1.*monthly-report v1/);
  await expect(valueOf(page, 'Seed memory')).toHaveText('Return rules v1');
  await expect(valueOf(page, 'Tools')).toHaveText('Files');
  await button('Edit return-policy').click();
  await upload('return-policy');
  await field('Resource change note').fill('Reconfirm the policy');
  await button('Save skill').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await button('Remove monthly-report').click();
  await button('Edit seed memory').click();
  await field('Memory text').fill('Keep the receipt.');
  await field('Resource change note').fill('Receipt required');
  await button('Save seed memory').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await save('Only the revised policy');
  await expect(valueOf(page, 'Skills')).toHaveText('return-policy v2');
  await expect(valueOf(page, 'Seed memory')).toHaveText('Return rules v2');
  await link('Version 1').click();
  await expect(valueOf(page, 'Seed memory')).toHaveText('Return rules v1');
  await expect(valueOf(page, 'Skills')).toContainText('return-policy v1');
  await page.goto(root + '/harness-configs/new');
  await field('Harness config name').fill('First policy again');
  await field('Skill version').selectOption({ label: 'return-policy v1' });
  await button('Add skill').click();
  await field('Memory').selectOption('on_from_seed');
  await field('Seed memory').selectOption({ label: 'Return rules v1' });
  await field('Harness build').selectOption({ label: 'OpenCode 1.19.6' });
  await expect(field('Memory')).toHaveAccessibleDescription(/no built-in memory/);
  await expect(field('Memory').locator('option:checked')).toBeDisabled();
  await field('Change note').fill('Reuse the original versions');
  await expect(button('Save version')).toBeDisabled();
  await field('Harness build').selectOption({ label: 'Hermes Agent 1.1.1' });
  await expect(field('Memory')).toHaveValue('on_from_seed');
  await expect(field('Seed memory').locator('option:checked')).toHaveText('Return rules v1');
  await save('Reuse the original versions');
  await expect(valueOf(page, 'Seed memory')).toHaveText('Return rules v1');
  await expect(valueOf(page, 'Skills')).toHaveText('return-policy v1');
});

test('two editors compare conflicting changes, confirm a new version and restore an earlier one', async ({
  page,
  browser,
}) => {
  await signIn(page, 'engineer');
  await expect(page).toHaveURL(/\/projects\/[^/]+\//);
  const root = new URL(page.url()).pathname.split('/').slice(0, 3).join('/');
  const mine = editor(page);
  const other = await browser.newPage({ baseURL: process.env['PLATFORM_URL'] ?? '' });
  const theirs = editor(other);
  try {
    await page.goto(root + '/harness-configs/new');
    await mine.field('Harness config name').fill('Night shift');
    await mine.field('System instructions').fill('Answer at night');
    await mine.save('Start');
    await expect(mine.field('System instructions')).toHaveValue('Answer at night');
    await expect(page.getByRole('heading', { name: 'Version history' })).toBeVisible();
    await signIn(other, 'admin');
    await other.goto(page.url());
    await theirs.field('System instructions').fill('Admin text');
    await mine.field('System instructions').fill('Engineer text');
    await mine.save('Engineer edit');
    await expect(valueOf(page, 'Instructions')).toHaveText('Engineer text');
    await theirs.save('Admin edit');
    await expect(other.getByText(/A newer version exists/)).toBeVisible();
    const diff = other.getByRole('region', { name: 'Changes from version 2' });
    await expect(diff.getByRole('row', { name: /Instructions/ })).toContainText(
      /Engineer text.*Admin text/,
    );
    await other.reload();
    await theirs.button('Resume draft').click();
    await expect(theirs.field('System instructions')).toHaveValue('Admin text');
    await theirs.field('Change note').fill('Admin edit');
    await theirs.button('Confirm new version').click();
    await expect(valueOf(other, 'Instructions')).toHaveText('Admin text');
    await theirs.link('Version 1').click();
    await theirs.field('Compare with').selectOption({ label: 'Version 3' });
    await expect(
      other
        .getByRole('region', { name: 'Version comparison' })
        .getByRole('row', { name: /Instructions/ }),
    ).toContainText(/Answer at night.*Admin text/);
    await expect(theirs.field('System instructions')).toHaveValue('Answer at night');
    await theirs.field('Change note').fill('Back to the first');
    await theirs.button('Confirm new version').click();
    await expect(
      other
        .getByRole('region', { name: 'Version history' })
        .getByRole('row', { name: /Version 4/ }),
    ).toContainText('Back to the first');
    await expect(valueOf(other, 'Instructions')).toHaveText('Answer at night');
    await expect(valueOf(other, 'Based on')).toHaveText('Version 1');
    await theirs.field('Author').selectOption({ label: 'Engineer' });
    const trail = other.getByRole('region', { name: 'Version history' });
    await expect(trail.getByRole('row')).toHaveCount(3);
    await expect(trail).toContainText('Engineer edit');
    await expect(trail).not.toContainText('Admin edit');
  } finally {
    await other.close();
  }
});

test('a proxy change is visible and upgrading the catalog pin is explicit', async ({ page }) => {
  const root = await freshProject(page, 'Catalog changes');
  const { field, link, save } = editor(page);
  const response = await page.request.post('/api/model-entries', {
    data: { name: 'zz-catalog-test', reason: 'Check a proxy alias' },
  });
  const added: unknown = await response.json();
  if (!added || typeof added !== 'object' || !('id' in added) || typeof added.id !== 'string')
    throw new Error('Missing test model');
  const path = '/api/model-entries/' + added.id;
  async function pointAt(realModel: string) {
    const entry: unknown = await (await page.request.get(path)).json();
    if (!entry || typeof entry !== 'object' || !('currentVersion' in entry))
      throw new Error('Missing catalog version');
    const v = entry.currentVersion;
    if (
      !v ||
      typeof v !== 'object' ||
      !('id' in v) ||
      !('content' in v) ||
      !v.content ||
      typeof v.content !== 'object'
    )
      throw new Error('Missing catalog content');
    const saved = await page.request.post(path + '/versions', {
      data: {
        baseVersionId: v.id,
        reason: 'Change upstream model',
        content: { ...v.content, realModel },
      },
    });
    expect(saved.ok()).toBe(true);
  }
  try {
    await pointAt('first-version');
    expect((await page.request.post(path + '/approve')).ok()).toBe(true);
    await page.goto(root + '/model-configs/new');
    await field('Model config name').fill('Proxy pin');
    await field('Model entry').selectOption({ label: 'zz-catalog-test' });
    await expect(page.getByText(/Real model first-version/)).toBeVisible();
    await save('First pin');
    await expect(valueOf(page, 'Model entry')).toHaveText('Version 2');
    await pointAt('updated-version');
    await page.reload();
    await expect(
      page.getByText(/proxy link changed from first-version to updated-version/),
    ).toBeVisible();
    await expect(field('Model entry version').locator('option:checked')).toHaveText('Version 2');
    await field('Model entry version').selectOption({ label: 'Version 3 · Current' });
    await save('Move to updated upstream model');
    await expect(valueOf(page, 'Real model')).toHaveText('updated-version');
    await link('Version 1').click();
    await expect(valueOf(page, 'Real model')).toHaveText('first-version');
    await page.request.post(path + '/disable');
    await page.reload();
    await expect(page.getByText(/zz-catalog-test is disabled/)).toBeVisible();
    await expect(field('Model entry').locator('option:checked')).toBeDisabled();
  } finally {
    await page.request.post(path + '/disable');
    await page.request.post('/api' + root + '/archive');
  }
});

test('an editor inspects usage, copies pinned resources, archives and restores from the library', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 810 });
  const root = await freshProject(page, 'Refunds library');
  const destination = await freshProject(page, 'Second shop');
  const { field, button, link, save } = editor(page);
  const modal = page.getByRole('dialog');
  const archive = async () => {
    await ((await modal.count()) ? modal : page.getByRole('main'))
      .getByRole('button', { name: 'Archive', exact: true })
      .click();
    await button('Confirm archive').click();
  };
  try {
    await page.goto(root + '/harness-configs/new');
    await field('Harness config name').fill('Refunds desk');
    await field('Harness build').selectOption({ label: 'Hermes Agent 1.1.1' });
    await field('Memory').selectOption('on_from_seed');
    await button('New seed memory').click();
    await field('Seed memory name').fill('Receipts');
    await field('Memory text').fill('Keep a receipt.');
    await field('Resource change note').fill('Initial terms');
    await button('Save seed memory').click();
    await expect(modal).toHaveCount(0);
    await button('Edit seed memory').click();
    await archive();
    await expect(modal).toHaveCount(0);
    await expect(field('Seed memory')).toHaveAccessibleDescription(/Choose a seed/);
    await button('Archived seed memories').click();
    await button('Restore Receipts').click();
    await expect(modal).toContainText('Receipts restored.');
    await button('Close').click();
    await field('Seed memory').selectOption({ label: 'Receipts v1' });
    await save('Refund setup');
    await expect(page.getByRole('heading', { name: 'Version history' })).toBeVisible();
    await button('Edit seed memory').click();
    await button('Usage and actions for Receipts').click();
    await expect(modal.getByRole('link', { name: 'Refunds desk v1' })).toBeVisible();
    await button('Close').click();
    await archive();
    await expect(modal.last()).toContainText('Archive the harness configs');
    await button('Close').click();
    await button('Cancel').click();
    await button('Usage and actions').click();
    await button('Copy to project').click();
    await field('Destination project').selectOption({ label: 'Second shop' });
    await button('Create copy').click();
    await expect(modal).toContainText('Copied to Second shop');
    await link('Open copy').click();
    await expect(page).toHaveURL(new RegExp(destination + '/harness-configs/'));
    await expect(valueOf(page, 'Seed memory')).toHaveText('Receipts v1');
    await button('Usage and actions').click();
    await button('Duplicate').click();
    await field('Copy name').fill('Independent copy');
    await button('Create copy').click();
    await link('Open copy').click();
    await expect(page.getByRole('heading', { name: 'Independent copy' })).toBeVisible();
    await archive();
    await expect(page.getByText('Archived', { exact: true })).toBeVisible();
    await page.getByRole('main').getByRole('link', { name: 'Harness Configs' }).click();
    await expect(link('Independent copy')).toHaveCount(0);
    await button('Archived harness configs').click();
    await button('Restore Independent copy').click();
    await button('Close').click();
    await expect(link('Independent copy')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
  } finally {
    await page.request.post('/api' + root + '/archive');
    await page.request.post('/api' + destination + '/archive');
  }
});

test('a harness editor can see the token ceiling and save without permission to run experiments', async ({
  browser,
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error('Missing test URL');
  const admin = await browser.newPage({ baseURL });
  await signIn(admin, 'admin');
  await admin.getByRole('navigation', { name: 'Main' }).getByText('Harness Configs').click();
  await expect(admin).toHaveURL(/\/projects\/[^/]+\/harness-configs$/);
  const project = new URL(admin.url()).pathname.replace(/\/harness-configs$/, '');
  const accounts: unknown = await (await admin.request.get('/api/accounts')).json();
  if (!Array.isArray(accounts)) throw new Error('Missing accounts');
  const account: unknown = accounts.find(
    (a: { email: string }) => a.email === 'second-engineer@test.example',
  );
  if (
    !account ||
    typeof account !== 'object' ||
    !('id' in account) ||
    typeof account.id !== 'string'
  )
    throw new Error('Missing editor');
  const role: unknown = await (
    await admin.request.post('/api/roles', {
      data: {
        name: 'Harness editor',
        grants: {
          'project.view': 'yes',
          'config.view': 'yes',
          'config.edit': 'yes',
          'adapter.view': 'yes',
        },
      },
    })
  ).json();
  if (!role || typeof role !== 'object' || !('id' in role) || typeof role.id !== 'string')
    throw new Error('Missing role');
  const membership = '/api' + project + '/people/' + account.id;
  const assign = async (id: string) => {
    expect((await admin.request.put(membership, { data: { roles: [id] } })).ok()).toBe(true);
  };
  try {
    await assign(role.id);
    await signIn(page, 'second engineer');
    expect((await page.request.get('/api/experiment-limits')).status()).toBe(403);
    await page.goto(project + '/harness-configs/new');
    const { field, save, button } = editor(page);
    await field('Harness config name').fill('Editor only');
    await field('Token budget').fill('500001');
    await expect(field('Token budget')).toHaveAccessibleDescription(/at most 500,000/i);
    await expect(button('Save version')).toBeDisabled();
    await field('Token budget').fill('500000');
    await save('No run permission required');
    await expect(valueOf(page, 'Change note')).toHaveText('No run permission required');
  } finally {
    await assign('engineer');
    expect((await admin.request.delete('/api/roles/' + role.id)).ok()).toBe(true);
    await admin.close();
  }
});
