import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';

test('the sidebar offers each role its screens', async ({ page }) => {
  const nav = page.getByRole('navigation', { name: 'Main' });
  for (const role of ['admin', 'engineer'] as const) {
    await signIn(page, role);
    await expect(nav).toBeVisible();
    for (const label of ['Evaluation', 'Build', 'Test content', 'Platform']) {
      await expect(nav.getByText(label, { exact: true })).toBeVisible();
    }
    for (const name of [
      'Experiments',
      'Change history',
      'Configs',
      'Tasks',
      'Rubrics',
      'Models',
      'Harness adapters',
      'Agent profiles',
      'People',
      'Chat and API',
    ]) {
      await expect(nav.getByRole('link', { name })).toBeVisible();
    }
    await expect(nav.getByRole('link', { name: 'Dashboard' })).toBeVisible();
    for (const label of ['Reviews', 'Project settings', 'Setup']) {
      const item = nav.getByText(label, { exact: true });
      if (role === 'engineer') await expect(item).toHaveCount(0);
      else await expect(nav.getByRole('link', { name: label })).toBeVisible();
    }
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  }
});

test('a project switch leaves detail behind and keeps the project across Setup', async ({
  page,
}) => {
  await signIn(page, 'admin');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav).toBeVisible();
  const name = 'Navigation project';
  const created = await page.request.post('/api/projects', { data: { name } });
  expect(created.ok()).toBe(true);
  const project: unknown = await created.json();
  if (
    !project ||
    typeof project !== 'object' ||
    !('id' in project) ||
    typeof project.id !== 'string'
  )
    throw new Error('Missing project id');
  const path = '/projects/' + project.id;
  try {
    await page.reload();
    await nav.getByRole('link', { name: 'Configs' }).click();
    await page.getByRole('link', { name: 'House config' }).click();
    await expect(page.getByRole('heading', { name: 'House config' })).toBeVisible();
    const picker = page.getByRole('combobox', { name: 'Project', exact: true });
    await picker.selectOption({ label: name });
    await expect(page).toHaveURL(path + '/configs');
    await expect(page.getByRole('heading', { name: 'No configs yet' })).toBeVisible();
    await nav.getByRole('link', { name: 'Setup' }).click();
    await expect(picker).toHaveValue(project.id);
    await expect(nav.getByRole('link', { name: 'Tasks' })).toHaveAttribute('href', path + '/tasks');
    await picker.selectOption({ label: 'Sample project' });
    await expect(page.getByRole('link', { name: 'House config' })).toBeVisible();
  } finally {
    expect((await page.request.post('/api' + path + '/archive')).ok()).toBe(true);
  }
});

test('a reviewer lands on Tasks and sees Reviews without experiment or config access', async ({
  page,
}) => {
  await page.route('**/api/session', (route) =>
    route.fulfill({
      json: {
        account: { id: 'reader', name: 'Ines', email: 'ines@test.example' },
        roles: ['reviewer'],
        permissions: {},
        projects: [
          {
            id: 'review',
            name: 'Review project',
            permissions: {
              'project.view': 'yes',
              'task.view': 'yes',
              'rubric.view': 'yes',
              'task.review': 'not-own',
              'chat.use': 'yes',
            },
          },
        ],
      },
    }),
  );
  for (const list of ['tasks', 'task-sets']) {
    await page.route('**/api/projects/review/' + list, (route) => route.fulfill({ json: [] }));
  }
  await page.route('**/api/access-contacts', (route) =>
    route.fulfill({ json: [{ name: 'Mara' }] }),
  );
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Account' })).toContainText('Reviewer');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Reviews' })).toHaveAttribute(
    'href',
    '/projects/review/reviews',
  );
  await expect(nav.getByText('Change history')).toBeVisible();
  for (const label of ['Dashboard', 'Experiments', 'Configs', 'Agent profiles', 'Platform']) {
    await expect(nav.getByText(label, { exact: true })).toHaveCount(0);
  }

  for (const path of ['/models', '/models/hidden', '/adapters']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Permission required' })).toBeVisible();
  }
});

test('the trail shows the effect and use of versions and clears an empty filter', async ({
  page,
}) => {
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Change history' }).click();
  await page.getByRole('button', { name: /^Harness/ }).click();
  const main = page.getByRole('main');
  await expect(main).toContainText('No rescore needed');
  await expect(main).toContainText(/Used by \d+ configs?, \d+ runs?/);
  await expect(main).toContainText('Reason: ');
  await expect(main.getByRole('button', { name: /Edit|Delete/ })).toHaveCount(0);
  const byPlatform = page.waitForResponse(
    (r) => r.url().includes('/trail?') && r.url().includes('by=platform'),
  );
  await page.getByLabel('Author', { exact: true }).selectOption('platform');
  await byPlatform;
  await main
    .getByRole('button', {
      name: /^(Judge|Reasoning|Answer|Checks|Criteria|Model|Settings|Question) 0$/,
    })
    .first()
    .click();
  await expect(page.getByText('No matching changes')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(main.getByRole('table').first()).toBeVisible();
});

test('first use offers a next step and any installed demo after a dashboard retry', async ({
  page,
}) => {
  await signIn(page, 'admin');
  await page.getByRole('navigation', { name: 'Main' }).waitFor();
  const created = await page.request.post('/api/projects', { data: { name: 'Dashboard project' } });
  const project: unknown = await created.json();
  if (
    !project ||
    typeof project !== 'object' ||
    !('id' in project) ||
    typeof project.id !== 'string'
  )
    throw new Error('Missing project');
  const root = '/projects/' + project.id;
  try {
    await page.route(
      '**/api' + root + '/dashboard?*',
      async (route) => {
        await expect(page.getByText('Loading dashboard…')).toBeVisible();
        await route.fulfill({ status: 400, json: { message: 'Unavailable' } });
      },
      { times: 1 },
    );
    const list = page.waitForResponse('**/api/projects?archived=false');
    await page.goto(root + '/dashboard');
    const projects: unknown = await (await list).json();
    if (!Array.isArray(projects)) throw new Error('Missing project list');
    const demo: unknown = projects.find(
      (p: unknown) => p && typeof p === 'object' && 'demo' in p && p.demo === true,
    );
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText('No budget set')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Plan an experiment' })).toBeVisible();
    const link = page.getByRole('link', { name: /Explore the demo/ });
    if (!demo) {
      await expect(link).toHaveCount(0);
    } else {
      if (typeof demo !== 'object' || !('id' in demo) || typeof demo.id !== 'string')
        throw new Error('Missing demo id');
      await expect(link).toHaveAttribute('href', '/projects/' + demo.id + '/experiments');
      await link.click();
      await expect(page.getByRole('row').filter({ hasText: /canned model/i })).toContainText(
        'Completed',
      );
    }
  } finally {
    await page.request.post('/api' + root + '/archive');
  }
});
