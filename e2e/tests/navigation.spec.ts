import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';

test('the sidebar offers each role its screens and marks those still unavailable', async ({
  page,
}) => {
  const nav = page.getByRole('navigation', { name: 'Main' });
  for (const role of ['admin', 'engineer'] as const) {
    await signIn(page, role);
    await expect(nav).toBeVisible();
    for (const label of ['Evaluation', 'Build', 'Test content', 'Platform']) {
      await expect(nav.getByText(label, { exact: true })).toBeVisible();
    }
    for (const name of [
      'Experiments',
      'Configs',
      'Tasks',
      'Models',
      'Harness adapters',
      'People',
    ]) {
      await expect(nav.getByRole('link', { name })).toBeVisible();
    }
    for (const label of [
      'Dashboard',
      'Change history',
      'Agent profiles',
      'Chat and API',
      'Rubrics',
    ]) {
      await expect(nav.getByText(label, { exact: true })).toHaveAttribute('aria-disabled', 'true');
    }
    for (const label of ['Reviews', 'Project settings', 'Setup']) {
      const item = nav.getByText(label, { exact: true });
      if (role === 'engineer') await expect(item).toHaveCount(0);
      else if (label === 'Reviews') await expect(item).toHaveAttribute('aria-disabled', 'true');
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
  await page.route('**/api/projects/review/tasks', (route) => route.fulfill({ json: [] }));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Account' })).toContainText('Reviewer');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByText('Reviews', { exact: true })).toHaveAttribute('aria-disabled', 'true');
  await expect(nav.getByText('Change history')).toBeVisible();
  for (const label of ['Dashboard', 'Experiments', 'Configs', 'Agent profiles', 'Platform']) {
    await expect(nav.getByText(label, { exact: true })).toHaveCount(0);
  }

  for (const path of ['/models', '/models/hidden', '/adapters']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Permission required' })).toBeVisible();
  }
});
