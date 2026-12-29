import { test, expect, type Page } from '@playwright/test';
import { signIn } from '../sign-in.js';
import { resultOf } from '../trial-page.js';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
test('an engineer keeps optional email choices and has no admin controls', async ({ page }) => {
  await signIn(page, 'engineer');
  await link(page, 'People').click();
  await expect(page.getByRole('heading', { name: 'Members' })).toBeVisible();
  await expect(button(page, 'Create role')).toHaveCount(0);
  await expect(link(page, 'View all')).toHaveCount(0);
  await link(page, 'Model Configs').click();
  await link(page, 'House model').click();
  await expect(page.getByRole('heading', { name: 'House model' })).toBeVisible();
  await button(page, 'Usage and actions').click();
  await expect(button(page, 'Archive')).toHaveCount(0);
  await expect(button(page, 'Delete')).toHaveCount(0);
  await button(page, 'Close').click();
  await page.getByRole('link', { name: /^Account of/ }).click();
  await expect(page.getByText('Required', { exact: true })).toHaveCount(4);
  const shared = page.getByRole('checkbox', { name: 'Shared pages' });
  await shared.click();
  await expect(shared).not.toBeChecked();
  await page.reload();
  await expect(shared).not.toBeChecked();
  await shared.click();
  await expect(shared).toBeChecked();
});

test('an admin gives a custom role and follows changes in the activity log', async ({ page }) => {
  await signIn(page, 'admin');
  await link(page, 'People').click();
  const row = (text: string) => page.getByRole('row').filter({ hasText: text });
  const role = 'Evidence reader';
  const member = row('engineer@test.example').filter({ hasNotText: 'second-engineer' });
  const roles = page.getByRole('region', { name: 'Roles', exact: true });
  const custom = roles.getByRole('row').filter({ hasText: role });
  const engineer = roles.getByRole('row').filter({ hasText: 'Engineer' });
  await expect(engineer).toContainText('Fixed');
  await engineer.getByRole('button', { name: 'Copy' }).click();
  await expect(page.getByLabel('Set up, tune and start experiments')).toBeChecked();
  await expect(page.getByLabel('Applies to: Rescore saved replies')).toHaveValue('own');
  await expect(page.getByLabel('Create custom roles')).toHaveCount(0);
  await expect(page.getByLabel('Create and change agents')).toHaveCount(0);
  await expect(page.getByRole('dialog')).not.toContainText(/agent profiles/i);
  for (const label of [
    'Create and change model and harness configs',
    'Create and change skills and seed memory',
    'See model and harness configs, skills, seed memory and their versions',
  ])
    await expect(page.getByLabel(label, { exact: true })).toBeChecked();
  await expect(page.getByLabel('See deployments and their history', { exact: true })).toBeChecked();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await button(page, 'Create role').click();
  await page.getByLabel('Role name').fill(role);
  await page.getByLabel(/See experiments, verdicts/).check();
  await button(page, 'Save role').click();
  await expect(custom).toBeVisible();
  await expect(page.getByLabel('Role', { exact: true }).getByText(role)).toHaveCount(1);
  await member.getByRole('button', { name: 'Edit roles' }).click();
  await page.getByLabel(role).check();
  await button(page, 'Save roles').click();
  await expect(member).toContainText(role);
  await custom.getByRole('button', { name: 'Delete role' }).click();
  await expect(roles.getByRole('alert')).toContainText('This role is in use.');
  await expect(roles.getByRole('alert')).toContainText('Held by Engineer');
  await member.getByRole('button', { name: 'Edit roles' }).click();
  await page.getByLabel(role).uncheck();
  await button(page, 'Save roles').click();
  await expect(member).not.toContainText(role);
  await custom.getByRole('button', { name: 'Delete role' }).click();
  await expect(custom).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Recent activity' })).toContainText(role);
  await expect(page.getByRole('region', { name: 'Recent activity' })).not.toContainText(
    'signed in',
  );
  const draft = 'Cleanup example';
  await link(page, 'Experiments').click();
  await button(page, 'New experiment').click();
  await page.getByRole('dialog').getByLabel('Name', { exact: true }).fill(draft);
  await button(page, 'Create draft').click();
  await button(page, 'Archive').click();
  await expect(button(page, 'Restore')).toBeVisible();
  await expect(button(page, 'Lock plan and run')).toHaveCount(0);
  await link(page, 'Project settings').click();
  const cleanup = page.getByRole('region', { name: 'Archive and cleanup' });
  const item = cleanup.getByRole('row').filter({ hasText: draft });
  await item.getByRole('button', { name: 'Restore' }).click();
  await expect(item).toHaveCount(0);
  await cleanup.getByRole('button', { name: 'Unused' }).click();
  await item.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await item.getByRole('button', { name: 'Delete' }).click();
  await button(page, 'Confirm deletion').click();
  await expect(item).toHaveCount(0);
  await link(page, 'People').click();
  await link(page, 'View all').click();
  for (const action of ['Item archived', 'Item restored', 'Item deleted']) {
    await expect(row(action).filter({ hasText: draft })).toBeVisible();
  }
  await expect(row('Signed in').first()).toBeVisible();
  await expect(row('Role saved').filter({ hasText: role })).toBeVisible();
  await expect(row('Role given').filter({ hasText: role })).toContainText('Engineer');
  await page.getByLabel('Person', { exact: true }).selectOption({ label: 'Mara' });
  await page.getByLabel('Action', { exact: true }).selectOption('role_given');
  await page.getByLabel('From (UTC)').fill(new Date().toISOString().slice(0, 10));
  await expect(row('Role given').filter({ hasText: role })).toBeVisible();
  await expect(row('Role saved')).toHaveCount(0);
});

test('a saved harness config protects its pinned skill from archive', async ({ page }) => {
  await signIn(page, 'admin');
  const made = await page.request.post('/api/projects', { data: { name: 'Skill dependencies' } });
  const project: unknown = await made.json();
  if (!project || typeof project !== 'object' || !('id' in project))
    throw new Error('Missing project');
  const root = '/projects/' + String(project.id);
  try {
    await page.goto(root + '/harness-configs/new');
    await page.getByLabel('Harness config name', { exact: true }).fill('Order analysis');
    await page
      .getByLabel('Harness build', { exact: true })
      .selectOption({ label: 'Hermes Agent 1.1.1' });
    await page
      .getByLabel('Skill version', { exact: true })
      .selectOption({ label: 'monthly-report v1' });
    await button(page, 'Add skill').click();
    await page.getByLabel('Change note').fill('Use the starter skill');
    await button(page, 'Save version').click();
    await expect(page.getByRole('heading', { name: 'Version history' })).toBeVisible();
    await button(page, 'Edit monthly-report').click();
    await button(page, 'Usage and actions for monthly-report').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('link', { name: 'Order analysis v1' })).toHaveAttribute(
      'href',
      /\/harness-configs\/[^/]+\/[^/]+$/,
    );
    await button(page, 'Close').click();
    await dialog.getByRole('button', { name: 'Archive', exact: true }).click();
    await button(page, 'Confirm archive').click();
    await expect(dialog.last()).toContainText('Archive the harness configs');
    await button(page, 'Close').click();
  } finally {
    await page.request.post('/api' + root + '/archive');
  }
});

test('Setup leads from a recorded verdict to a failed trial without a proxy key', async ({
  page,
}) => {
  await page.route('**/api/projects/*/experiments', async (route) => {
    const response = await route.fetch();
    const entries: unknown = await response.json();
    if (!Array.isArray(entries)) throw new Error('Missing experiment list');
    const rows: unknown[] = entries;
    const recorded = rows.find(
      (entry) => entry && typeof entry === 'object' && 'demo' in entry && entry.demo,
    );
    if (!recorded || typeof recorded !== 'object') return route.fulfill({ response });
    const newer = {
      ...recorded,
      id: '00000000-0000-4000-8000-000000000001',
      demo: false,
      name: 'Newer experiment',
    };
    await route.fulfill({ response, json: [newer, ...rows] });
  });
  await signIn(page, 'admin');
  const checklist = page.getByRole('region', { name: 'Setup checklist' });
  await expect(checklist.getByRole('rowheader')).toHaveCount(6);
  await expect(page.getByRole('region', { name: 'Services' }).getByRole('rowheader')).toHaveCount(
    8,
  );
  await expect(page.getByText(/items? needs? action/)).toBeVisible();
  await checklist
    .getByRole('row')
    .filter({ hasText: 'Email' })
    .getByRole('button', { name: 'Configure' })
    .click();
  await expect(page.getByLabel('Server', { exact: true })).toBeFocused();
  expect(
    await page.getByLabel('From address').evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await expect(page.getByRole('heading', { name: 'LiteLLM proxy' })).toBeVisible();
  await link(page, 'Open demo experiment').click();
  await expect(page.getByText('Better', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('columnheader', { name: /All tasks.*10 tasks/ })).toBeVisible();
  await link(page, 'Validity').click();
  await expect(page.getByRole('region', { name: 'Score versions' })).toContainText('Official');
  await expect(page.getByRole('region', { name: 'Statistical calibration' })).toContainText(
    'True effect',
  );
  await link(page, 'Report').click();
  await expect(page.getByText('Demo · canned model', { exact: true })).toBeVisible();
  await expect(page.getByText(/Published · version/)).toBeVisible();
  await expect(link(page, 'Edit draft')).toHaveCount(0);
  await link(page, 'Results').click();
  await link(page, 'Failed trials').click();
  const failed = page.getByRole('row').filter({ hasText: 'Failed' }).first();
  await expect(failed).toContainText('Demo');
  await failed.getByRole('link', { name: /Trial \d+/ }).click();
  await expect(resultOf(page)).toContainText('Failed');
  await expect(
    page.getByText(/Recorded with a real harness and the canned model\. Read-only/),
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Timeline' }).getByRole('list').first(),
  ).toBeVisible();
  await expect(button(page, 'Share')).toHaveCount(0);
  await page.locator('main a[href*="/tasks/"]').first().click();
  const validation = page.getByRole('region', { name: /Validation/ });
  await expect(validation).toContainText('Checks that the reference solution passes');
  await expect(validation.getByRole('alert')).toHaveCount(0);
});

test('archiving the open project never points its settings at another project', async ({
  page,
}) => {
  await signIn(page, 'admin');
  await link(page, 'Project settings').click();
  const demoName = page.getByRole('rowheader').filter({ hasText: 'Demo recorded' });
  await expect(demoName.getByText('Demo', { exact: true })).toBeVisible();
  expect(
    await demoName.evaluate((cell) => {
      const link = cell.querySelector('a');
      const name = link?.getBoundingClientRect();
      const badge = link?.nextElementSibling?.getBoundingClientRect();
      return !!name && !!badge && (badge.left > name.right || badge.top > name.bottom);
    }),
  ).toBe(true);
  await button(page, 'New project').click();
  await page.getByLabel('Project name').fill('Archive from here');
  await button(page, 'Create project').click();
  await expect(page).toHaveURL(/\/harness-configs$/);
  await link(page, 'Project settings').click();
  const row = page.getByRole('row').filter({ hasText: 'Archive from here' });
  const archive = row.getByRole('button', { name: 'Archive project' });
  await archive.click();
  await expect(page.getByRole('dialog')).toContainText('Archive from here');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await archive.click();
  await button(page, 'Confirm archive').click();
  await expect(page.getByText('Archive from here archived.')).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Archive from here is archived/)).toBeVisible();
  await expect(button(page, 'Save defaults')).toHaveCount(0);
  await row.getByRole('button', { name: 'Restore' }).click();
  await expect(button(page, 'Save defaults')).toBeVisible();
  await page.route('**/api/experiment-limits', (r) => r.fulfill({ status: 500 }));
  await page.reload();
  await expect(page.getByRole('region', { name: 'Experiment limits' })).toContainText(
    'did not answer',
  );
});

test('roles count active holders separately from invitations', async ({ page }) => {
  await signIn(page, 'admin');
  await expect(link(page, 'People')).toBeVisible();
  const accounts: unknown = await (await page.request.get('/api/accounts')).json();
  if (!Array.isArray(accounts)) throw new Error('Missing accounts');
  const members: unknown[] = accounts;
  const count = members.filter(
    (m) =>
      m &&
      typeof m === 'object' &&
      'state' in m &&
      m.state === 'active' &&
      'roles' in m &&
      Array.isArray(m.roles) &&
      m.roles.some(
        (r: unknown) => r && typeof r === 'object' && 'role' in r && r.role === 'decision_maker',
      ),
  ).length;
  expect(count).toBeGreaterThan(0);
  await page.route('**/api/roles', async (route) => {
    const res = await route.fetch();
    const roles: unknown = await res.json();
    if (!Array.isArray(roles)) throw new Error('Missing roles');
    const rows: unknown[] = roles;
    for (const role of rows)
      if (
        role &&
        typeof role === 'object' &&
        'id' in role &&
        role.id === 'decision_maker' &&
        'inUseBy' in role &&
        Array.isArray(role.inUseBy)
      )
        role.inUseBy.push({
          id: '00000000-0000-4000-8000-000000000001',
          projectId: null,
          name: 'invited@test.example',
        });
    await route.fulfill({ response: res, json: rows });
  });
  await link(page, 'People').click();
  await expect(
    page
      .getByRole('region', { name: 'Roles', exact: true })
      .getByRole('row')
      .filter({ hasText: 'Decision maker' })
      .getByRole('cell')
      .nth(1),
  ).toHaveText(String(count));
});

test('an admin manages a harness config from its list and the project archive', async ({
  page,
}) => {
  await signIn(page, 'admin');
  const response = await page.request.post('/api/projects', { data: { name: 'Library cleanup' } });
  const project: unknown = await response.json();
  if (!project || typeof project !== 'object' || !('id' in project))
    throw new Error('Missing project');
  const root = '/projects/' + String(project.id);
  try {
    await page.goto(root + '/harness-configs');
    await link(page, 'File analysis').click();
    await expect(page.getByLabel('Harness build', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Version history' })).toBeVisible();
    await button(page, 'Rename').click();
    await page
      .getByRole('dialog', { name: 'Rename harness config' })
      .getByLabel('Name')
      .fill('Statement analysis');
    await button(page, 'Save name').click();
    await button(page, 'Disable').click();
    await button(page, 'Confirm disable').click();
    const row = page.getByRole('row').filter({ hasText: 'Statement analysis' });
    await expect(page.getByText('Disabled', { exact: true })).toBeVisible();
    await page.reload();
    await button(page, 'Enable').click();
    await expect(button(page, 'Disable')).toBeVisible();
    await button(page, 'Archive').click();
    await button(page, 'Confirm archive').click();
    await expect(page.getByText('Archived', { exact: true })).toBeVisible();
    await link(page, 'Project settings').click();
    await row.getByRole('button', { name: 'Restore' }).click();
    await expect(row).toHaveCount(0);
    const cleanup = page.getByRole('region', { name: 'Archive and cleanup' });
    await cleanup.getByRole('button', { name: 'Unused' }).click();
    await cleanup.getByLabel('Search by name or type').fill('Statement');
    await row.getByRole('button', { name: 'Delete' }).click();
    await button(page, 'Confirm deletion').click();
    await expect(row).toHaveCount(0);
    await page.goto(root + '/harness-configs');
    await expect(link(page, 'File analysis')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Latest versions' })).toBeVisible();
    await expect(row).toHaveCount(0);
    await page.goto(root + '/settings');
    const workspace = page
      .getByRole('region', { name: 'Projects', exact: true })
      .getByRole('row')
      .filter({ hasText: 'Library cleanup' });
    await workspace.getByRole('button', { name: 'Delete project' }).click();
    await button(page, 'Confirm deletion').click();
    await expect(page).not.toHaveURL(new RegExp(root + '/settings'));
    await expect(workspace).toHaveCount(0);
  } finally {
    await page.request.post('/api' + root + '/archive');
  }
});
