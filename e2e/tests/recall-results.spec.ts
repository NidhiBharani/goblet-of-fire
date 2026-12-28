import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';
import { expectExperimentScreen } from '../experiment-screen.js';
import { startExperiment } from '../start-experiment.js';
test('an Engineer follows a changed task from a completed comparison to a failed trial and back', async ({
  page,
}) => {
  test.setTimeout(300_000);
  await signIn(page, 'engineer');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  const region = (name: string) => page.getByRole('region', { name });
  const filter = page.getByRole('group', { name: 'Awaiting diagnosis' });
  const main = Array.from(
    { length: 12 },
    (_, index) =>
      'Recall ' +
      String(index + 1).padStart(2, '0') +
      ', ' +
      (index < 10 ? 'second model only' : 'both models'),
  );
  const { address } = await startExperiment(page, 'Customer recall', {
    main,
    trialsPerTask: { main: 1, other: 1 },
  });
  await page.goto(address + '/run');
  await expect(async () => {
    await page.reload();
    await expect(region('Event log')).toContainText('Completed', { timeout: 2_000 });
  }).toPass({ timeout: 240_000 });
  await expectExperimentScreen(page, 'Customer recall', 'Completed');
  await page
    .getByRole('navigation', { name: 'Experiment' })
    .getByRole('link', { name: 'Results' })
    .click();
  // Ten of the twelve tasks move from a failure to a pass.
  await expect(region('Low-signal tasks')).toContainText(/Always (passed|failed)/);
  await expect(async () => {
    await page.reload();
    await expect(region('Verdict')).toContainText('Better', { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expectExperimentScreen(page, 'Customer recall', 'Completed');
  await expect(region('Verdict')).toContainText('+83.3 points');
  await expect(filter).toHaveText('Awaiting diagnosis: none');
  const name = 'Recall 01, second model only';
  const changed = region('Main tasks').getByRole('row').filter({ hasText: name });
  await expect(changed).toContainText('+100');
  await changed.getByRole('button', { name }).click();
  const trials = page.getByRole('table', { name: 'Trials of ' + name });
  await expect(trials).toBeVisible();
  await expect(filter).toBeVisible();
  await trials
    .getByRole('row')
    .filter({ hasText: 'Failed: wrong result' })
    .getByRole('link')
    .click();
  await expect(page.getByRole('main')).toContainText('Failed: wrong result');
  await expect(region('Timeline')).toContainText('Model call');
  await page.locator('.crumb').getByRole('link', { name: 'Customer recall' }).click();
  await expect(trials).toBeVisible();
  await expect(region('Verdict')).toContainText('Better');
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await expect(
    page
      .getByRole('row')
      .filter({ has: page.getByRole('link', { name: 'Customer recall', exact: true }) }),
  ).toContainText('Better');
  await expect(filter).toBeVisible();
  await expectExperimentScreen(page, 'Experiments');
  await page.getByRole('navigation', { name: 'Main' }).getByText('Task Sets').click();
  await expect(region('Low-signal tasks')).toContainText(/Always (passed|failed)/);
});
