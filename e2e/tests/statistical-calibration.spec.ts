import { expect, test } from '@playwright/test';
import { compose } from '../compose.js';
import { expectExperimentScreen } from '../experiment-screen.js';
import { signIn } from '../sign-in.js';

/** Real trials, and simulated runs that take a while on a busy machine. */
test.setTimeout(300_000);

test.afterEach(() => {
  compose('up', '--detach', '--wait', '--no-recreate');
});

test('an engineer follows the statistical calibration of a locked experiment on its Validity tab', async ({
  page,
}) => {
  const region = (name: string) => page.getByRole('region', { name });
  const tabs = page.getByRole('navigation', { name: 'Experiment' });
  const card = region('Statistical calibration');

  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Experiments' }).click();
  await page.getByRole('button', { name: 'New experiment' }).click();
  await page.getByLabel('Name').fill('Calibrated');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Calibrated' })).toBeVisible();
  await expect(tabs.getByText('Validity')).toHaveAttribute('aria-disabled', 'true');
  const configs = region('Configs');
  await configs.getByLabel('Baseline').selectOption('House config, version 1');
  await configs.getByRole('button', { name: 'Add config' }).click();
  await configs.getByLabel('Config version').selectOption('Second model, version 1');
  await configs.getByLabel('Label').fill('Second model');
  await page.getByLabel('Expected outcome').fill('The second model remembers more.');
  await region('Agents').getByLabel('Shop assistant').check();
  const tasks = region('Tasks');
  await tasks.getByRole('checkbox', { name: 'Main all shown' }).check();
  await tasks.getByLabel('Trials per main task').fill('1');
  await page.getByLabel('Spending cap in tokens').fill('1000000');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved');

  compose('stop', 'grading');
  await page.getByRole('button', { name: 'Lock plan and run' }).click();
  await expect(page).toHaveURL(/\/run$/);
  await tabs.getByRole('link', { name: 'Validity' }).click();
  await expect(card).toContainText('The grading service, which works it out, is not reachable.', {
    timeout: 30_000,
  });
  await expect(card.getByRole('alert')).toBeHidden();

  // The card follows by itself.
  compose('start', 'grading');
  await expect(card).toContainText('Being worked out', { timeout: 60_000 });
  await expect(card.getByRole('row')).toHaveCount(5, { timeout: 200_000 });
  await expectExperimentScreen(page, 'Calibrated');
  await expect(card).toContainText(
    'Method: a paired permutation test on per-task pass rates, with the Holm correction for 1 comparison. Intervals come from 10,000 bootstrap resamples of tasks and trials.',
  );
  await expect(card).toContainText('12 main tasks with 1 trial each, 1,500 runs per effect');
  await expect(card.getByRole('rowheader')).toHaveText([
    'No effect',
    'Large effect, 20% to 80%',
    'Medium effect, 40% to 80%',
    'Small effect, 50% to 75%',
  ]);
  const cells = (effect: string) =>
    card.getByRole('row').filter({ hasText: effect }).getByRole('cell');
  // With one trial on each of 12 tasks a task changes by 1, 0 or -1, so the test is a sign test on the
  // tasks that change. Summed over all the ways 12 tasks can change, it is significant with this
  // chance: no effect 1.4%, 20% to 80% 72%, 50% to 75% 9.9%. Four standard errors of 1,500 runs are
  // 1.2, 4.6 and 3.1 points, and the seed is another each time.
  await expect(cells('No effect')).toHaveText([
    /^(Under 1|1|2|3)% of runs$/,
    'Few false positives',
  ]);
  await expect(cells('Large effect')).toHaveText([
    /^(6[7-9]|7[0-7])% of runs$/,
    'Often inconclusive',
  ]);
  await expect(cells('Small effect')).toHaveText([
    /^([789]|1[0-3])% of runs$/,
    'Often inconclusive',
  ]);

  // Every trial of both configs leaves its evidence, and no task here has a rubric.
  const applied = region('Settings applied');
  const setting = (name: string) =>
    applied.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) });
  await expect(applied).toContainText('24 of 24 scored trials match across 2 configs', {
    timeout: 200_000,
  });
  await expect(applied.getByLabel('Config')).toHaveValue(/.+/);
  await expect(applied.getByRole('option', { selected: true })).toHaveText('Second model');
  await expect(setting('Memory').getByRole('cell')).toHaveText([
    'On',
    'Loaded, empty at start',
    'Match',
  ]);
  await expect(setting('Temperature').getByRole('cell')).toHaveText([
    'Model default',
    'Not sent',
    'Match',
  ]);
  await expect(setting('Step budget').getByRole('cell')).toHaveText([
    '30',
    /^Not reached, \d+ at most$/,
    'Within budget',
  ]);
  await expect(setting('Model served').getByRole('cell')).toHaveText([
    'qwen4-max',
    'qwen4-max',
    'Match',
  ]);
  await applied.getByLabel('Config').selectOption('Baseline');
  await expect(setting('Model served')).toContainText('deepseek-v4-pro');
  const judge = region('Judge reliability');
  await expect(judge).toContainText('None used');
  await expect(judge).toContainText(/Tasks reviewed\s*\d+ of 12/);

  // A trial whose settings did not arrive and a judged plan need runs of their own, which the API
  // tests have. Here the page gets their answer.
  const configVersionId = await applied.getByLabel('Config').inputValue();
  await page.route('**/api/**/validity', (route) =>
    route.fulfill({
      json: {
        settings: {
          scored: 23,
          matching: 23,
          modelUnchecked: 4,
          withoutEvidence: 0,
          configs: [
            {
              configVersionId,
              settings: [
                {
                  setting: 'max_output_tokens',
                  requested: null,
                  applied: [
                    { value: null, trials: 11, matches: true },
                    { value: 333, trials: 1, matches: false },
                  ],
                },
                { setting: 'temperature', requested: null, applied: [] },
              ],
              mostSteps: 1,
              fewerStepsInTasks: false,
              differing: [
                {
                  trialId: configVersionId,
                  taskName: 'Recall 01',
                  index: 1,
                  scored: false,
                  settings: ['max_output_tokens'],
                },
              ],
            },
          ],
        },
        judge: {
          name: 'qwen4-max',
          realModel: 'qwen4-max',
          agreement: { percent: 87, total: 150 },
        },
        tasks: { reviewed: 11, total: 12 },
      },
    }),
  );
  await tabs.getByRole('link', { name: 'Run', exact: true }).click();
  await expect(page).toHaveURL(/\/run$/);
  await tabs.getByRole('link', { name: 'Validity' }).click();
  await expect(setting('Max output tokens')).toContainText('333 (1 trial)');
  await expect(setting('Max output tokens')).toContainText('Differs in 1 trial');
  await expect(setting('Temperature')).toContainText('No evidence');
  await expect(applied.getByRole('link', { name: 'Recall 01, trial 1' })).toBeVisible();
  await expect(applied).toContainText('Not scored');
  await expect(applied).toContainText('In 4 of these the model served could not be compared');
  await expect(judge).toContainText('87% of 150 marks');
  await expect(judge.getByRole('link', { name: 'view calibration' })).toHaveAttribute(
    'href',
    '/judge-calibration',
  );
});
