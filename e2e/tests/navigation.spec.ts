import { expect, test, type Page } from '@playwright/test';
import { signIn } from '../sign-in.js';

test('the sidebar offers each role its screens', async ({ page }) => {
  const nav = page.getByRole('navigation', { name: 'Main' });
  for (const role of ['admin', 'engineer'] as const) {
    await signIn(page, role);
    await expect(nav).toBeVisible();
    for (const label of ['Build', 'Evaluate', 'Deploy', 'Platform']) {
      await expect(nav.getByText(label, { exact: true })).toBeVisible();
    }
    for (const name of [
      'Experiments',
      'Change history',
      'Model Configs',
      'Task Sets',
      'Rubrics',
      'Models',
      'Harness adapters',
      'Harness Configs',
      'People',
      'Chat',
      'Playground',
      'Chat Deployments',
      'API Deployments',
    ]) {
      await expect(nav.getByRole('link', { name, exact: true })).toBeVisible();
    }
    for (const label of ['Agent profiles', 'Configs', 'Chat and API'])
      await expect(nav.getByText(label, { exact: true })).toHaveCount(0);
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
    await nav.getByRole('link', { name: 'Model Configs' }).click();
    await page.getByRole('link', { name: 'House model' }).click();
    await expect(page.getByRole('heading', { name: 'House model' })).toBeVisible();
    const picker = page.getByRole('combobox', { name: 'Project', exact: true });
    await picker.selectOption({ label: name });
    await expect(page).toHaveURL(path + '/model-configs');
    await expect(page.getByRole('heading', { name: 'No model configs yet' })).toBeVisible();
    await nav.getByRole('link', { name: 'Setup' }).click();
    await expect(picker).toHaveValue(project.id);
    await expect(nav.getByRole('link', { name: 'Task Sets' })).toHaveAttribute(
      'href',
      path + '/tasks',
    );
    await picker.selectOption({ label: 'Sample project' });
    await expect(page.getByRole('link', { name: 'House model' })).toBeVisible();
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
  // The API knows no such session. An answer of its own would send the person to sign in.
  for (const read of ['projects/review/tasks', 'projects/review/task-sets', 'access-contacts']) {
    await page.route('**/api/' + read, (route) => route.fulfill({ json: [] }));
  }
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Account' })).toContainText('Reviewer');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Reviews' })).toHaveAttribute(
    'href',
    '/projects/review/reviews',
  );
  for (const label of ['Chat', 'Playground', 'Task Sets'])
    await expect(nav.getByRole('link', { name: label, exact: true })).toBeVisible();
  await expect(nav.getByText('Change history')).toBeVisible();
  for (const label of [
    'Dashboard',
    'Experiments',
    'Model Configs',
    'Harness Configs',
    'Chat Deployments',
    'API Deployments',
    'Platform',
  ]) {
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
  const harness = main
    .getByRole('row')
    .filter({ hasText: 'File analysis' })
    .filter({ hasText: 'Harness config, version 1' })
    .first();
  await harness.getByText('First version').click();
  await expect(harness).toContainText('Hermes Agent 1.1.1');
  if (await harness.locator('summary').filter({ hasText: 'more changes' }).count())
    await harness.locator('summary').filter({ hasText: 'more changes' }).click();
  await expect(harness).toContainText('monthly-report v1');
  await expect(harness).toContainText('File analysis v1');
  await expect(harness.getByRole('link', { name: 'File analysis', exact: true })).toHaveAttribute(
    'href',
    /\/harness-configs\/[^/]+\/[^/]+$/,
  );
  await expect(main).toContainText(/Used by \d+ configs?, \d+ runs?/);
  await expect(main).toContainText('Reason: ');
  await expect(main.getByRole('button', { name: /Edit|Delete/ })).toHaveCount(0);
  await page.getByRole('button', { name: /^Model / }).click();
  const model = main
    .getByRole('row')
    .filter({ hasText: 'House model' })
    .filter({ hasText: 'Model config, version 1' })
    .first();
  await model.getByText('First version').click();
  await expect(model).toContainText('deepseek-v4-pro v1');
  await expect(model.getByRole('link', { name: 'House model', exact: true })).toHaveAttribute(
    'href',
    /\/model-configs\/[^/]+\/[^/]+$/,
  );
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

test('the code of a page is asked for again, and a page that stays lost says so', async ({
  page,
}) => {
  await signIn(page, 'admin');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav).toBeVisible();
  // Only the first request is lost, as when the network changes for a moment.
  await page.route('**/assets/ModelsPage-*.js', (route) => route.abort(), { times: 1 });
  await nav.getByRole('link', { name: 'Models', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Models', exact: true })).toBeVisible();

  const root = await projectPath(page);
  // An upgrade took the file away: nothing brings it back but the new version of the app.
  const file = '**/assets/ConfigLibrary-*.js';
  await page.route(file, (route) => route.fulfill({ status: 404 }));
  await nav.getByRole('link', { name: 'Harness Configs' }).click();
  await expect(page.getByRole('heading', { name: 'Page not available' })).toBeVisible();
  await page.goto(root + '/harness-configs');
  await expect(page.getByRole('heading', { name: 'Page not available' })).toBeVisible();
  await page.unroute(file);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Harness Configs', exact: true })).toBeVisible();

  // Lost before the app has started, when only the page itself can say so.
  const start = '**/assets/index-*.js';
  await page.route(start, (route) => route.abort());
  await page.goto(root + '/harness-configs');
  await expect(page.getByText('Goblet of Fire has not started.')).toBeVisible();
  await page.unroute(start);
  await page.getByRole('link', { name: 'Load the page again' }).click();
  await expect(page.getByRole('heading', { name: 'Harness Configs', exact: true })).toBeVisible();
});

test('a card whose read failed is read again on its own', async ({ page }) => {
  await signIn(page, 'admin');
  let answers = false;
  await page.route('**/api/mail-server', (route) =>
    answers ? route.fallback() : route.fulfill({ status: 500, json: { message: 'Broken' } }),
  );
  await page.goto('/setup');
  const card = page.getByRole('region', { name: 'Email server' });
  // The page asks a few times by itself before it says so.
  await expect(card.getByRole('alert')).toContainText('did not answer', { timeout: 20_000 });
  answers = true;
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(card.getByLabel('From address')).toBeVisible();
  await expect(card.getByRole('alert')).toHaveCount(0);
});

test('a phone keeps the open tab, the account and what a failed read is about in view', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await signIn(page, 'admin');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav).toBeVisible();
  const root = await projectPath(page);
  const header = page.getByRole('complementary');
  const height = async () => (await header.boundingBox())?.height;
  await page.goto(root + '/api-deployments');
  await expect(nav.getByRole('link', { name: 'API Deployments' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(nav.getByRole('link', { name: 'API Deployments' })).toBeInViewport({ ratio: 1 });
  const before = await height();

  await page.route('**/api/session', async (route) => {
    const response = await route.fetch();
    const session: unknown = await response.json();
    if (session && typeof session === 'object' && 'projects' in session) {
      const { projects } = session;
      if (Array.isArray(projects))
        for (const project of projects)
          Object.assign(project, { name: 'Customer support quality and refunds, Northern region' });
    }
    await route.fulfill({ response, json: session });
  });
  const experiment = '/experiments/00000000-0000-4000-8000-000000000000';
  let answers = 500;
  await page.route('**/api' + root + experiment, (route) =>
    route.fulfill({ status: answers, json: { message: 'This project has no such experiment.' } }),
  );
  await page.goto(root + experiment + '/validity');
  await expect(page.getByRole('heading', { name: 'Experiment', exact: true })).toBeVisible();
  const tab = page
    .getByRole('navigation', { name: 'Experiment', exact: true })
    .getByRole('link', { name: 'Validity' });
  await expect(tab).toHaveAttribute('aria-current', 'page');
  await expect(tab).toBeInViewport({ ratio: 1 });
  expect(await height()).toBe(before);
  await expect(page.getByRole('alert')).toContainText('Experiment could not be loaded.', {
    timeout: 20_000,
  });

  // A no is final, so nothing offers to ask again.
  answers = 404;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('alert')).toContainText('no such experiment');
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Experiments', exact: true }).last().click();
  await expect(page).toHaveURL(root + '/experiments');
});

/** The address of the project the sidebar is in. */
async function projectPath(page: Page): Promise<string> {
  const link = page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Harness Configs' });
  return ((await link.getAttribute('href')) ?? '').replace('/harness-configs', '');
}
