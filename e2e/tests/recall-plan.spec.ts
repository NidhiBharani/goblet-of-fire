import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';
import { expectExperimentScreen } from '../experiment-screen.js';
import { compose } from '../compose.js';
test('an Engineer saves and locks a 24-trial model comparison from a preset', async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page, 'engineer');
  const region = (name: string) => page.getByRole('region', { name });
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await page.getByRole('button', { name: 'New experiment' }).click();
  await page.getByLabel('Name').fill('Customer recall plan');
  await page.getByRole('button', { name: 'Create draft' }).click();
  const tasks = region('Tasks');
  const useAll = tasks.getByLabel('Use all shown');
  // Hold the real preview in transit. An edit before the preset arrives would be lost.
  const resume = Promise.withResolvers<undefined>();
  await page.route(
    '**/matrix/preview',
    async (route) => {
      await resume.promise;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await region('Preset comparison').getByRole('button', { name: 'Model comparison' }).click();
    await expect(useAll).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  } finally {
    resume.resolve(undefined);
  }
  await expect(useAll).toBeChecked();
  await useAll.uncheck();
  await tasks.getByLabel('Tag', { exact: true }).selectOption('Customer memory');
  await tasks.getByLabel('Main all shown').check();
  await expect(region('Preset comparison')).toContainText('12 main tasks decide the verdict');
  await page.getByLabel('Expected outcome').fill('The second model recalls more orders.');
  await region('Tasks').getByLabel('Trials per main task').fill('1');
  await expect(region('Tasks')).toContainText('= 24 trials');
  await expectExperimentScreen(page, 'Customer recall plan', 'Draft');
  const estimate = region('Cost estimate');
  await estimate.getByLabel('Spending cap in tokens').fill('1000000');
  await expect(estimate).toContainText('12 trials ×');
  await expect(estimate).toContainText('÷ 4 concurrent trials =');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved');
  // The event is recorded at lock. The results test runs the comparison.
  const start = page.getByRole('button', { name: 'Lock plan and run' });
  await expect(start).toBeEnabled();
  compose('pause', 'orchestrator');
  try {
    await start.click();
    await expect(page).toHaveURL(/\/run$/);
    await expect(region('Event log')).toContainText('Started');

    const path = new URL(page.url()).pathname.replace(/\/run$/, '/cancel');
    expect((await page.request.post('/api' + path)).ok()).toBe(true);
  } finally {
    compose('unpause', 'orchestrator');
  }
});
