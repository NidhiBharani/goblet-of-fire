import { expect, test, type Locator, type Page } from '@playwright/test';
import { compose } from '../compose.js';
import { signIn } from '../sign-in.js';

// Simulated runs take some seconds each, and more on a busy machine.
const answered = { timeout: 60_000 };

test.afterEach(() => {
  compose('up', '--detach', '--wait', '--no-recreate');
});

const card = (page: Page) => page.getByRole('region', { name: 'Sample size' });

async function requiredIn(sampleSize: Locator): Promise<number> {
  const text = sampleSize.getByText(/^[\d,]+ main tasks required$/);
  await expect(text).toBeVisible(answered);
  return Number((await text.innerText()).replace(/\D/g, ''));
}

/** A new draft on which nothing is chosen but one config to compare. */
async function newDraft(page: Page, name: string): Promise<void> {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Experiments' }).click();
  await page.getByRole('button', { name: 'New experiment' }).click();
  await page.getByLabel('Name').fill(name);
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  const configs = page.getByRole('region', { name: 'Configs' });
  await configs.getByRole('button', { name: 'Add config' }).click();
  await configs.getByLabel('Config version').selectOption('Fewer steps, version 1');
}

test('an engineer sizes a plan, takes the number of trials with a reason, and finds it after a reload', async ({
  page,
}) => {
  test.setTimeout(240_000);
  await newDraft(page, 'Sized');
  const sampleSize = card(page);
  await expect(sampleSize).toContainText('Enter both pass rates');
  // It starts from the plan's own number of trials.
  await expect(sampleSize.getByLabel('Trials')).toHaveValue('5');

  await sampleSize.getByLabel('Baseline, %').fill('95');
  await sampleSize.getByLabel('Expected, %').fill('99');
  const forOne = await requiredIn(sampleSize);
  await expect(sampleSize).toContainText('0 main tasks selected. No gap is detectable');
  // (NORMSINV(0.975) + 0.84)^2 x ((0.0475 + 0.0099) / 5 + 0.04) / 0.04^2 = 252.2, rounded up.
  await expect(
    sampleSize.getByText('Tasks required', { exact: true }).locator(':scope + dd'),
  ).toHaveText('253');

  // One more compared config, and nothing entered again. The sheet's formula gives 306 for two.
  const configs = page.getByRole('region', { name: 'Configs' });
  await configs.getByRole('button', { name: 'Add config' }).click();
  await expect(
    sampleSize.getByText('Tasks required', { exact: true }).locator(':scope + dd'),
  ).toHaveText('306', answered);
  expect(await requiredIn(sampleSize)).toBeGreaterThanOrEqual(forOne);
  await configs
    .getByRole('button', { name: /^Remove/ })
    .last()
    .click();
  await configs.getByLabel('Baseline').selectOption('House config, version 1');

  // Enough main tasks, then too few.
  await page.getByRole('region', { name: 'Agents' }).getByLabel('Platform tester').check();
  const tasks = page.getByRole('region', { name: 'Tasks' });
  await tasks.getByRole('checkbox', { name: 'Main all shown' }).check();
  await sampleSize.getByLabel('Baseline, %').fill('20');
  await sampleSize.getByLabel('Expected, %').fill('80');
  await expect(sampleSize).toContainText(/\d+ main tasks selected\. Sufficient\./, answered);
  // A separate verdict for an agent is one more comparison.
  await expect(sampleSize).toContainText('with 1 comparison');
  const separate = page
    .getByRole('region', { name: 'Agents' })
    .getByRole('checkbox', { name: /Platform tester.*Fewer steps v1/ });
  await separate.check();
  await expect(sampleSize).toContainText('with 2 comparisons', answered);
  await separate.uncheck();
  await sampleSize.getByLabel('Expected, %').fill('25');
  await expect(sampleSize).toContainText(
    /\d+ main tasks selected\. Only a rise to about \d+% or higher is detectable\./,
    answered,
  );

  // Taking the number needs a reason.
  await sampleSize.getByLabel('Expected, %').fill('80');
  await sampleSize.getByLabel('Trials').fill('4');
  await expect(sampleSize).toContainText('Sufficient', answered);
  await sampleSize.getByRole('button', { name: 'Use 4 trials per main task' }).click();
  await expect(sampleSize).not.toContainText('Chosen');
  await expect(tasks.getByLabel('Trials per main task')).toHaveValue('5');
  await sampleSize.getByLabel('Reason').fill('Four are enough for a gap this large.');
  await sampleSize.getByRole('button', { name: 'Use 4 trials per main task' }).click();
  await expect(tasks.getByLabel('Trials per main task')).toHaveValue('4');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved');

  await page.reload();
  const chosen = sampleSize.getByRole('group', { name: 'Chosen' });
  await expect(chosen).toContainText('4 trials per main task');
  await expect(chosen).toContainText('Four are enough for a gap this large.');
  await expect(chosen).toContainText('20% to 80%');
  await expect(chosen).toContainText('Sufficient');
  await expect(sampleSize.getByLabel('Baseline, %')).toHaveValue('20');
  await expect(sampleSize.getByLabel('Expected, %')).toHaveValue('80');

  // A plan changed afterwards no longer has the size that was chosen.
  await expect(chosen).not.toContainText('The plan has changed since');
  await tasks.getByLabel('Trials per main task').fill('2');
  await expect(chosen).toContainText('The plan has changed since');
});

test('without the grading service the card says so, and the plan is still saved', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await newDraft(page, 'Without a planner');
  compose('stop', 'grading');

  const sampleSize = card(page);
  await sampleSize.getByLabel('Baseline, %').fill('20');
  await sampleSize.getByLabel('Expected, %').fill('80');
  await expect(sampleSize.getByRole('alert')).toContainText(
    'The grading service, which works out the sample size, is not reachable.',
    answered,
  );

  await page.getByLabel('Expected outcome').fill('Twenty steps are enough.');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved');

  compose('up', '--detach', '--wait', '--no-recreate');
  await sampleSize.getByRole('button', { name: 'Try again' }).click();
  await expect(sampleSize).toContainText('main tasks required', answered);
});
