import { expect, test } from '@playwright/test';
import { compose } from '../compose.js';
import { signIn } from '../sign-in.js';

test.afterEach(() => {
  compose('up', '--detach', '--wait', '--no-recreate');
});

test('the status page reports each service and follows one that goes down', async ({ page }) => {
  const service = (name: string) =>
    page.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) });

  await signIn(page, 'admin');

  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Setup' })).toBeVisible();
  for (const name of ['API', 'PostgreSQL', 'Redis', 'Grading service']) {
    await expect(service(name)).toContainText('Reachable');
  }

  compose('stop', 'grading');
  await expect(service('Grading service')).toContainText('Not reachable', { timeout: 15_000 });
  await expect(service('PostgreSQL')).toContainText('Reachable');

  compose('stop', 'postgres');
  await expect(service('PostgreSQL')).toContainText('Not reachable', { timeout: 15_000 });
  await expect(service('API')).toContainText('Reachable');

  compose('stop', 'api');
  await expect(service('API')).toContainText('Not reachable', { timeout: 15_000 });
  // Only the API can say how the others are.
  await expect(service('PostgreSQL')).toContainText('Unknown');
});
