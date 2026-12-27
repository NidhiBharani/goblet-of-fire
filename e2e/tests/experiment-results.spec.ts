import { startExperiment } from '../start-experiment.js';
import { mailText } from '../mail.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseComparisonResult, type ComparisonResult } from '@goblet/contracts';
import { expect, test, type Page } from '@playwright/test';
import { compose } from '../compose.js';
import { signIn } from '../sign-in.js';
import { resultOf } from '../trial-page.js';

/** Each experiment here is up to 26 real trials. */
test.setTimeout(300_000);

const region = (page: Page, name: string) => page.getByRole('region', { name });
/** The value beside a name on the verdict card. */
const figure = (page: Page, name: string) =>
  region(page, 'Verdict')
    .locator('dl > div')
    .filter({ has: page.getByRole('term').filter({ hasText: name }) })
    .getByRole('definition');
const filter = (page: Page) => page.getByRole('group', { name: 'Awaiting diagnosis' });

async function openExperiments(page: Page): Promise<void> {
  await signIn(page, 'engineer');
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Experiments' })).toBeVisible();
}

async function waitForVerdict(page: Page, timeout = 280_000): Promise<void> {
  await expect(page).toHaveURL(/\/results(?:\?|$)/);
  await expect(async () => {
    await page.reload();
    await expect(region(page, 'Verdict')).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout });
}

test('an engineer opens the verdict of a completed experiment, and leaves out the trials awaiting diagnosis', async ({
  page,
}) => {
  await openExperiments(page);
  // Nothing takes the trials yet.
  compose('pause', 'orchestrator');
  let address: string;
  try {
    ({ address } = await startExperiment(page, 'Verdict', {
      baselinePrice: { inputUsdPerMillion: 1, outputUsdPerMillion: 2 },
      // The second model passes the ten, and Slow check awaits a diagnosis on both.
      main: [
        ...Array.from(
          { length: 10 },
          (_, index) => `Recall ${String(index + 1).padStart(2, '0')}, second model only`,
        ),
        'Slow check',
      ],
      trialsPerTask: { main: 1, other: 5 },
      analysis: { confidenceLevel: 90, maximumUnscored: 10 },
    }));
    await page.goto(address);
    await page
      .getByRole('navigation', { name: 'Experiment' })
      .getByRole('link', { name: 'Results' })
      .click();
    await expect(page.getByText('Results are shown once every trial has ended.')).toBeVisible();
    await expect(region(page, 'Verdict')).toBeHidden();
    await expect(page.getByText(/pass rate/i)).toBeHidden();
    await page.getByRole('link', { name: 'Failures', exact: true }).click();
    await expect(page.getByText('Failures unavailable')).toBeVisible();
    await page.getByRole('link', { name: 'Results', exact: true }).click();
    // Its runs and their tasks wait. Nothing of them is left out or missing.
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Experiments' })
      .click();
    await page.getByRole('link', { name: 'Runs', exact: true }).click();
    const started = region(page, 'Run figures');
    await started
      .getByRole('columnheader')
      .getByRole('link', { name: /^Run \d/ })
      .last()
      .click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^Run \d+$/);
    await expect(started.getByRole('row', { name: /^Slow check/ })).toContainText('Pending');
    await expect(started).not.toContainText(/Left out|Not in this run|Unknown/);
  } finally {
    compose('unpause', 'orchestrator');
  }
  await page.goto(address + '/results');
  await waitForVerdict(page);

  const comparison = page.getByRole('group', { name: 'Compared config' }).getByRole('button');
  await expect(comparison).toHaveText(/Qwen\s*Better\s*\+90\.9\s*points/);
  const verdict = region(page, 'Verdict');
  await expect(verdict).toContainText('Better');
  await expect(page.getByText('Model price unknown', { exact: true })).toHaveCount(1);
  await expect(page.getByText(/× unknown/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Plan follow-up' })).toHaveCount(0);
  // Ten differences of +1 and one of 0: p = 4 / 2^11, and one comparison corrects nothing.
  await expect(figure(page, 'Change')).toHaveText('+90.9 points');
  await expect(figure(page, '90% interval')).toHaveText(/^\+\d+(\.\d)? to \+100 points$/);
  await expect(figure(page, 'Raw p-value')).toHaveText('0.00195');
  await expect(figure(page, 'Corrected p-value')).toHaveText('0.00195');
  await expect(figure(page, 'Failed trials')).toContainText('11 of 11 → 1 of 11');
  await expect(figure(page, 'Failed trials')).toContainText('11 times fewer');
  expect(
    await figure(page, 'Failed trials').evaluate((el) => {
      const [count, ratio] = Array.from(el.children, (child) => child.getBoundingClientRect());
      return !!count && !!ratio && (ratio.left > count.right || ratio.top >= count.bottom);
    }),
  ).toBe(true);
  expect(
    await comparison
      .locator('b')
      .first()
      .evaluate((el) => el.clientWidth >= Math.min(el.parentElement?.clientWidth ?? 0, 70)),
  ).toBe(true);
  await expect(figure(page, 'Baseline')).toHaveText('0%');
  await expect(figure(page, 'Qwen')).toHaveText('90.9%');
  await expect(verdict).toContainText(
    'Paired permutation test on 11 main tasks, Holm-corrected for 1 planned comparison. Interval from 10,000 resamples of tasks and trials.',
  );

  const conditions = region(page, 'Analysis conditions');
  await expect(conditions.getByRole('listitem')).toHaveText([
    /^The confidence level is 90%, lower than the default of 95%/,
    /^Up to 10% of the trials of a config may be unscored, more than the default of 5%/,
  ]);
  await expect(conditions).toContainText('90%, default 95%');
  await expect(conditions).toContainText('10%, default 5%');
  await expect(conditions).toContainText('1, default 5');

  const costs = region(page, 'Cost and latency');
  const qwen = costs.getByRole('row').filter({ hasText: 'Qwen' });
  await expect(qwen).toContainText('90.9%');
  await expect(costs).toContainText('No passed trial');
  await expect(costs).toContainText('agent cost only');
  await expect(qwen.locator('td .muted')).toHaveCount(3);
  await expect(qwen.getByText('Unknown', { exact: true })).toHaveCount(2);
  const spend = region(page, 'Estimated and actual spend');
  await expect(spend).toContainText('/ 1,000,000');
  await expect(spend).not.toContainText(/\d\.\d+ × \$/);
  await expect(spend).toContainText('Incomplete');
  const grid = region(page, 'Results by agent');
  await expect(grid).toContainText('Platform tester');
  await expect(grid).toContainText('No verdict');
  await expect(grid).toContainText('90.9%');
  await expect(spend.getByRole('row').filter({ hasText: 'Retries' })).toContainText(
    'Not estimated',
  );
  await expect(spend.getByRole('row').filter({ hasText: 'Judge' })).toContainText('None');
  const changes = region(page, 'Main tasks');
  const rows = changes.locator('tbody > tr');
  await expect(rows).toHaveCount(11);
  await expect(rows.first()).toContainText('Slow check');
  await expect(rows.last()).toContainText('+100');
  await expect(filter(page)).toContainText('Awaiting diagnosis: 2');
  const counted = filter(page).getByRole('button', { name: 'Counted as failures' });
  const leftOut = filter(page).getByRole('button', { name: 'Left out' });
  await expect(counted).toHaveAttribute('aria-pressed', 'true');
  await leftOut.click();
  await expect(leftOut).toHaveAttribute('aria-pressed', 'true');
  await expect(counted).toHaveAttribute('aria-pressed', 'false');
  await expect(figure(page, 'Qwen')).toHaveText('100%');
  await expect(figure(page, 'Failed trials')).toContainText('10 of 10 → 0 of 10');
  await expect(verdict).toContainText(
    '2 trials awaiting diagnosis are left out. The recorded verdict counts them as failures: Better.',
  );

  await expect(qwen.getByRole('cell').first()).toContainText('100%');
  await expect(grid).toContainText('No pass rate');
  await expect(rows.last()).toContainText('Left out because half or fewer');
  const name = 'Recall 01, second model only';
  await changes.getByRole('button', { name }).click();
  const trials = changes.getByRole('table', { name: 'Trials of ' + name });
  await expect(trials.getByRole('row')).toHaveCount(3);
  await expect(trials).toContainText('Run order');
  await expect(trials).toContainText('1 · Failed: wrong result');
  await trials
    .getByRole('row')
    .filter({ hasText: 'Failed: wrong result' })
    .getByRole('link')
    .click();
  await expect(region(page, 'Timeline')).toContainText('Model call');
  await page.locator('.crumb').getByRole('link', { name: 'Verdict' }).click();
  await expect(trials).toBeVisible();
  await expect(leftOut).toHaveAttribute('aria-pressed', 'true');
  // The address keeps the choice, through a reload and the other tabs.
  await page.reload();
  await expect(leftOut).toHaveAttribute('aria-pressed', 'true');
  const tabs = page.getByRole('navigation', { name: 'Experiment' });
  await tabs.getByRole('link', { name: 'Run' }).click();
  await expect(page).toHaveURL(/\/run\?/);
  await tabs.getByRole('link', { name: 'Results' }).click();
  await expect(figure(page, 'Qwen')).toHaveText('100%');
  await counted.click();
  await expect(figure(page, 'Qwen')).toHaveText('90.9%');
  await expect(page).toHaveURL(new RegExp(`${address}/results$`));
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  const row = page
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name: 'Verdict', exact: true }) })
    .filter({ hasText: 'Engineer' });
  await expect(row).toContainText('Better');
  await leftOut.click();
  await expect(row).toContainText('Left out: 2 awaiting diagnosis');
  await row.getByRole('link').click();
  await expect(figure(page, 'Qwen')).toHaveText('100%');
  await tabs.getByRole('link', { name: 'Validity' }).click();
  const versions = region(page, 'Score versions');
  const rescore = region(page, 'Rescore saved replies');
  await rescore.getByLabel('Rescoring reason').fill('Remove a timing dependency');
  await rescore.getByLabel('Leave out Slow check', { exact: true }).check();
  await rescore.getByLabel('Reason to leave out Slow check').fill('Check did not finish');
  await rescore.getByRole('button', { name: 'Estimate rescoring cost' }).click();
  await expect(rescore).toContainText('0 calls');
  await rescore.getByRole('button', { name: 'Rescore saved replies' }).click();
  await versions.getByRole('button', { name: 'Make version 2 official' }).click({ timeout: 90000 });
  await expect(versions).toContainText(/Version 2\s*Official/);
  await tabs.getByRole('link', { name: 'Results' }).click();
  await expect(page.getByText('Official score version 2')).toBeVisible();
  await expect(page.getByText('Left out · Slow check · Check did not finish')).toBeVisible();
  const revisions = region(page, 'Revised results');
  await expect(revisions).toContainText('Recorded verdict · Score version 1');
  await expect(revisions).toContainText('Revised · Score version 2');
  await revisions.getByRole('link', { name: /Recorded trials/ }).click();
  await expect(page).toHaveURL(/scoring=recorded/);
  const evidence = region(page, 'Trials');
  await expect(evidence).toContainText('Score version 1');
  const slow = evidence.getByRole('row').filter({ hasText: 'Slow check' });
  await expect(slow).toHaveCount(2);
  await slow.first().getByRole('link').click();
  await expect(page.getByText('Recorded result, score version 1')).toBeVisible();
  await expect(resultOf(page)).toHaveText('Failed: awaiting diagnosis');
  await page.locator('.crumb').getByRole('link', { name: 'Verdict' }).click();
  await revisions.getByRole('link', { name: /Revised trials/ }).click();
  await expect(page).toHaveURL(/scoreVersion=2/);
  await expect(evidence).toContainText('Score version 2');
  await expect(slow).toHaveCount(0);
  await evidence.getByRole('link', { name: 'Trial 1', exact: true }).first().click();
  await expect(page.getByText('Trial result, score version 2')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Task used for scoring' })).toBeVisible();
});

/** What the contract's examples of a comparison result hold, as far as it is read here. */
function isExamples(content: unknown): content is { valid: Record<string, unknown> } {
  return typeof content === 'object' && content !== null && 'valid' in content;
}

/** An example of the contract, with these ids in place of its own. */
function readExample(name: string, ids: Record<string, string>): ComparisonResult {
  const folder = resolve(import.meta.dirname, '../../packages/contracts/examples');
  const content: unknown = JSON.parse(
    readFileSync(resolve(folder, 'ComparisonResult.json'), 'utf8'),
  );
  if (!isExamples(content)) throw new Error('The contract has no examples');
  let text = JSON.stringify(content.valid[name]);
  for (const [theirs, own] of Object.entries(ids)) text = text.replaceAll(theirs, own);
  return parseComparisonResult(JSON.parse(text));
}

test('No verdict names its rule and the fix, and every verdict and rule has its words', async ({
  page,
}) => {
  await openExperiments(page);
  // Everything at its default but the spending cap, with the one task of its agent.
  const { address, baselineId, comparedId } = await startExperiment(page, 'Defaults', {
    main: ['Order total'],
  });
  await page.goto(`${address}/results`);
  await waitForVerdict(page);

  const verdict = region(page, 'Verdict');
  await expect(verdict).toContainText('No verdict');
  await expect(verdict).toContainText('Only 1 main task was compared, and a verdict needs 10.');
  await expect(verdict).toContainText('Compare at least 10 main tasks.');
  await expect(region(page, 'Analysis conditions')).toContainText(
    /Changed from the defaults\s*Spending cap\s*1,000,000 tokens, default None\s*Scoring/,
  );
  await expect(filter(page)).toHaveText('Awaiting diagnosis: none');
  await expect(filter(page).getByRole('button')).toHaveCount(0);

  // The cases that would take many more trials, or cannot happen yet, are the contract's examples.
  let shown: ComparisonResult;
  await page.route('**/api/projects/*/experiments/*/results', async (route) => {
    const json = {
      state: 'worked out',
      revised: null,
      reviews: [],
      taskSetVersionId: null,
      taskSetName: null,
      taskSetNumber: null,
      incompleteReviewIds: [],
      awaitingDiagnosis: 0,
      countedAsFailures: shown,
    };
    await route.fulfill({ json: { ...json, leftOut: shown } });
  });
  const cases: [example: string, words: string[]][] = [
    ['three comparisons, corrected', ['Better', '0.00195', '0.00586', '98.3% interval']],
    ['worse, and inconclusive', ['Worse', '−100 points', '0 of 20 → 20 of 20']],
    ['same', ['Same', 'The whole interval lies inside the minimum difference']],
    [
      'too many trials not scored',
      [
        'No verdict',
        '6% of the trials of Qwen have no score (6 of 100), over the maximum of 5%.',
        'Run the trials that were not scored again.',
      ],
    ],
    [
      'a verdict that would flip',
      [
        'No verdict',
        'The verdict would change from Better to Inconclusive if the missing trials were failures.',
        'Run the trials that were not scored again.',
      ],
    ],
    [
      'cancelled, with no main task left',
      ['No verdict', 'The experiment was cancelled.', 'Run the experiment again'],
    ],
  ];
  for (const [example, words] of cases) {
    shown = readExample(example, { 'house-v4': baselineId, 'memory-off-v1': comparedId });
    await page.reload();
    for (const text of words) await expect(verdict, example).toContainText(text);
  }

  shown = readExample('worse, and inconclusive', { 'candidate-v2': comparedId });
  await page.reload();
  await page.getByRole('group', { name: 'Compared config' }).getByRole('button').last().click();
  await expect(verdict).toContainText('Inconclusive');
  await expect(verdict).toContainText('A difference of up to 20 points could still be hidden.');
  // The sample size planner itself answers, for the pass rates shown and the size of this experiment.
  await expect(region(page, 'Follow-up experiment')).toContainText(
    /Detecting the observed gap of [\d.]+ points requires [\d,]+ main tasks, at 5 trials per main task\. This experiment has 1\./,
    { timeout: 60_000 },
  );
});

test('the plan locks a separate agent comparison and the grid keeps its measure and rows', async ({
  page,
}) => {
  await openExperiments(page);
  const { address } = await startExperiment(page, 'Shop comparison', {
    draft: true,
    main: [
      ...Array.from(
        { length: 10 },
        (_, i) => 'Recall ' + String(i + 1).padStart(2, '0') + ', second model only',
      ),
      'Recall 11, both models',
      'Recall 12, both models',
    ],
    other: ['Report 12, neither model'],
    trialsPerTask: { main: 1, other: 1 },
  });
  await page.goto(address);
  const shop = page.getByRole('checkbox', { name: 'Shop assistant Qwen', exact: true });
  await expect(shop).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Code helper Qwen', exact: true })).toHaveCount(
    0,
  );
  await shop.check();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await page.getByRole('button', { name: 'Lock plan and run' }).click();
  await expect(page).toHaveURL(/\/run$/);
  await page.goto(address);
  await expect(shop).toBeChecked();
  await expect(shop).toBeDisabled();
  await page.goto(address + '/results');
  await waitForVerdict(page);
  await expect(region(page, 'Verdict')).toContainText('Holm-corrected for 2 planned comparisons');
  const grid = region(page, 'Results by agent');
  await expect(grid).toContainText('Shop assistant · Qwen');
  await expect(grid).toContainText('Better');
  await expect(grid).toContainText('Qwen ranges from 0% on Code helper to 100% on Shop assistant');
  const row = grid.getByRole('row').filter({ hasText: 'Qwen' }).first();
  await expect(row.getByRole('cell')).toHaveText([
    /92.3%.*76.9 points/,
    /100%.*83.3 points/,
    /0%.*0 points/,
  ]);
  await expect(region(page, 'Main tasks').getByRole('row').last()).toContainText('Other tasks (1)');
  await grid.getByLabel('Measure').selectOption('cost_per_trial_usd');
  await expect(grid).toContainText('Unknown');
  await grid.getByRole('button', { name: 'By agent' }).click();
  await expect(page).toHaveURL(/rows=groups/);
  await page.reload();
  await expect(grid.getByLabel('Measure')).toHaveValue('cost_per_trial_usd');
  await expect(grid.getByRole('rowheader', { name: 'Shop assistant' })).toBeVisible();
});

test('only planned pairs have verdicts and an exploratory comparison uses the same diagnosis filter', async ({
  page,
}) => {
  await openExperiments(page);
  const { address } = await startExperiment(page, 'Pairs', {
    main: ['Recall 01, second model only', 'Slow check'],
    secondBuild: true,
    trialsPerTask: { main: 1, other: 1 },
    analysis: { groupBy: 'grader' },
  });
  await page.goto(address + '/results');
  await waitForVerdict(page);
  const verdict = region(page, 'Verdict');
  await expect(verdict).toContainText('Axis comparedModel');
  await expect(verdict).toContainText(
    'Harness build, Temperature, Thinking effort, Max output tokens, Step budget, Token budget',
  );
  await expect(region(page, 'Results by grader')).toContainText('Final answer matches');
  await page.getByRole('button', { name: 'Exploratory comparison' }).click();
  const pair = region(page, 'Exploratory comparison');
  await expect(pair).toContainText('New build against Qwen');
  await expect(pair).toContainText('Harness version, model');
  await expect(pair).toContainText('The cause cannot be isolated');
  await expect(pair).toContainText('95% interval');
  await expect(pair).toContainText('−50 points');
  await expect(verdict).toHaveCount(0);
  await expect(filter(page)).toContainText('Awaiting diagnosis: 2');
  await filter(page).getByRole('button', { name: 'Left out' }).click();
  await expect(pair).toContainText('−100 points');
  await expect(region(page, 'Main tasks')).toContainText('Left out because half or fewer');
  await page.getByRole('link', { name: 'Back to planned comparisons' }).click();
  await expect(verdict).toBeVisible();
  await expect(filter(page)).toContainText('Awaiting diagnosis: 3');
});

test('from verdict to a failed trial, a cross-check and a corrected diagnosis', async ({
  page,
  browser,
}) => {
  await openExperiments(page);
  const name = 'Recall 01, second model only';
  const { address } = await startExperiment(page, 'Inspection', {
    main: [name, 'Slow check'],
    trialsPerTask: { main: 1, other: 1 },
    inspection: { traceDetail: 'without_tool_output', retainedFiles: 'none' },
  });
  await page.goto(address + '/results');
  await waitForVerdict(page);
  const tab = (name: string) =>
    page.getByRole('navigation', { name: 'Experiment' }).getByRole('link', { name, exact: true });
  await region(page, 'Verdict')
    .getByRole('definition')
    .filter({ hasText: '0%' })
    .first()
    .getByRole('link')
    .click();
  await expect(page).toHaveURL(/counts-as=scored/);
  await expect(region(page, 'Trials').getByRole('row')).toHaveCount(3);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // Nothing of a trial is cut off at the edge of the table: neither its result nor its config.
  const table = region(page, 'Trials').getByRole('table');
  expect(
    await table.evaluate(({ parentElement: box }) => (box ? box.scrollWidth - box.clientWidth : 1)),
  ).toBeLessThanOrEqual(0);
  await expect(table.getByRole('row').nth(1).getByText('Baseline')).toHaveCount(2);
  await expect(table.getByRole('row').nth(1).getByText('Baseline').first()).toBeVisible();
  await tab('Failures').click();
  await filter(page).getByRole('button', { name: 'Left out' }).click();
  const pending = region(page, 'Needs classification');
  await expect(pending.getByRole('article')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await pending.getByRole('button', { name: 'Classify' }).click();
  await pending.getByRole('combobox').selectOption('loop');
  await pending.getByRole('button', { name: 'Save category' }).click();
  await expect(pending).toContainText('No trials need classification');
  const loop = region(page, 'Failures by category').getByRole('row').filter({ hasText: 'Loop' });
  await expect(loop).toContainText('−1');
  await loop.getByRole('link', { name: '1', exact: true }).click();
  await expect(page).toHaveURL(/category=loop/);
  await expect(filter(page).getByRole('button', { name: 'Left out' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const list = region(page, 'Trials');
  await expect(list.getByRole('row')).toHaveCount(2);
  await list.getByRole('link', { name: 'Trial 1' }).click();
  const category = region(page, 'Failure category');
  await expect(category).toContainText('Loop');
  await category.getByRole('button', { name: 'Classify' }).click();
  await category.getByRole('combobox').selectOption('unknown');
  await category.getByRole('button', { name: 'Save category' }).click();
  await expect(category).toContainText('Unknown');
  await page.goto(address + '/results');
  await region(page, 'Main tasks').getByRole('button', { name }).click();
  await page
    .getByRole('table', { name: 'Trials of ' + name })
    .getByRole('row')
    .filter({ hasText: 'Failed: wrong result' })
    .getByRole('link')
    .click();
  await expect(resultOf(page)).toHaveText('Failed: wrong result');
  await expect(page.getByText(/Tool output left out by Trace detail/)).toBeVisible();
  await expect(page.getByText(/Changed files left out by Retained files/)).toBeVisible();
  await expect(
    region(page, 'Grader results').locator('summary').filter({ hasText: 'Reference solution' }),
  ).toHaveCount(0);
  const failedTrial = page.url();
  const others = region(page, 'Task trials').getByRole('listitem');
  await expect(others).toHaveText([/Baseline\s*0 of 1 passed/, /Qwen\s*1 of 1 passed/]);
  await expect(others.first().getByRole('link')).toHaveAttribute('aria-current', 'page');
  await expect(others.last().getByRole('link', { name: 'Trial 1, Passed' })).toBeVisible();
  await page.getByRole('link', { name: 'Compare with passing trial' }).click();
  await expect(page.getByRole('heading', { name: 'Trial comparison' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'House config, trial 1' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Second model, trial 1' })).toBeVisible();
  await page.goto(failedTrial);
  await others.last().getByRole('link').click();
  await expect(resultOf(page)).toHaveText('Passed');
  await expect(page.getByRole('link', { name: 'Compare with passing trial' })).toHaveCount(0);
  await page.goto(failedTrial);
  await expect(resultOf(page)).toHaveText('Failed: wrong result');
  const reader = await browser.newPage();
  try {
    await signIn(reader, 'decision maker');
    await expect(reader.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await reader.goto(page.url());
    await expect(region(reader, 'Diagnosis')).toContainText('No diagnosis yet');
    await expect(
      reader.getByRole('button', { name: /Classify|Cross-check|Save diagnosis/ }),
    ).toHaveCount(0);
    await expect(region(reader, 'Grader results')).not.toContainText('Reference solution');
  } finally {
    await reader.close();
  }
  const diagnosis = region(page, 'Diagnosis');
  await diagnosis.getByRole('button', { name: 'Cross-check' }).press('Enter');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: /Second model v1/ }).check();
  await dialog.getByLabel('Trials per config').fill('1');
  await dialog.getByLabel('Hypothesis').fill('Only the second model passes');
  const start = dialog.getByRole('button', { name: 'Start cross-check' });
  await expect(start).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Estimate spend' }).click();
  await expect(dialog).toContainText('Estimated spend');
  await start.click();
  await expect(page.getByText(/count in no verdict/)).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: 'Second model' });
  await expect(row).toContainText('Model');
  await row.getByRole('link', { name: 'Passed' }).click({ timeout: 90000 });
  await expect(page.getByText(/Cross-check trial. Counts in no verdict/)).toBeVisible();
  await page.getByRole('link', { name: 'Cross-check grid' }).click();
  await page.getByRole('link', { name: 'Original trial' }).click();
  const cause = diagnosis.getByLabel('Cause');
  await expect(cause).toHaveValue('');
  await cause.selectOption('model');
  await expect(diagnosis).toContainText('Counts as a failure');
  await diagnosis.getByLabel('Diagnosis note').fill('Only the baseline failed');
  await diagnosis.getByRole('button', { name: 'Save diagnosis' }).click();
  await expect(diagnosis.getByText('Only the baseline failed')).toBeVisible();
  await cause.selectOption('task');
  await expect(diagnosis).toContainText('Left out of the pass rate');
  await diagnosis.getByLabel('Diagnosis note').fill('The check was too narrow');
  await diagnosis.getByRole('button', { name: 'Save diagnosis' }).click();
  await expect(resultOf(page)).toHaveText('Not scored: task fault');
  await expect(diagnosis).toContainText('Only the baseline failed');
  await expect(diagnosis.getByRole('link', { name: 'View task' })).toBeVisible();
  await expect(diagnosis.getByRole('link', { name: 'Rescoring on Validity' })).toHaveAttribute(
    'href',
    /validity/,
  );
  await page.locator('.crumb').getByRole('link', { name: 'Inspection' }).click();
  await expect(page).toHaveURL(/\/results\?task=/);
  await expect(async () => {
    await page.reload();
    const revision = region(page, 'Revised results');
    await expect(revision).toContainText('The check was too narrow', { timeout: 2000 });
    await expect(revision).toContainText('Recorded verdict · Score version 1');
    await expect(revision).toContainText('Revised · Score version 1');
  }).toPass({ timeout: 60000 });
});

test('a suggestion remains separate from the failure category until accepted', async ({ page }) => {
  await signIn(page, 'admin');
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Experiments' })).toBeVisible();
  const models: unknown = await (await page.request.get('/api/judges')).json();
  if (!Array.isArray(models)) throw new Error('Expected models');
  const model: unknown = models.find(
    (entry: unknown) =>
      entry && typeof entry === 'object' && 'name' in entry && entry.name === 'qwen4-max',
  );
  if (!model || typeof model !== 'object' || !('modelEntryId' in model))
    throw new Error('Missing canned model');
  const assignment = await page.request.put('/api/model-assignments/default_model', {
    data: { modelEntryId: model.modelEntryId },
  });
  expect(assignment.ok()).toBe(true);
  const { address } = await startExperiment(page, 'Failure suggestions', {
    scripts: true,
    main: ['Suggestion evidence'],
    trialsPerTask: { main: 1, other: 1 },
    inspection: { suggestFailureCauses: true },
  });
  await page.goto(address + '/results');
  await waitForVerdict(page);
  await page.getByRole('link', { name: 'Failures', exact: true }).click();
  const entry = region(page, 'Needs classification')
    .getByRole('article')
    .filter({ hasText: 'Baseline' });
  await expect(entry).toContainText('AI suggestion: Wrong tool');
  await expect(entry).toContainText('Reply with the total');
  await entry.getByRole('button', { name: 'Accept' }).click();
  await expect(entry).toHaveCount(0);
  await region(page, 'Failures by category')
    .getByRole('row')
    .filter({ hasText: 'Wrong tool' })
    .getByRole('link', { name: '1', exact: true })
    .click();
  await region(page, 'Trials').getByRole('link', { name: 'Trial 1' }).click();
  await expect(region(page, 'Failure category')).toContainText('Wrong tool');
  await expect(
    region(page, 'Grader results').getByText('Reference solution', { exact: true }),
  ).toBeVisible();
});

test('an engineer compares runs, publishes evidence and shares that version with a decision maker', async ({
  page,
}) => {
  test.setTimeout(720_000);
  await openExperiments(page);
  const name = 'Recall report';
  const { address } = await startExperiment(page, name, {
    main: Array.from(
      { length: 10 },
      (_, i) => 'Recall ' + String(i + 1).padStart(2, '0') + ', second model only',
    ),
    secondBuild: true,
    trialsPerTask: { main: 1, other: 1 },
  });
  await page.goto(address + '/results');
  // Three configurations run 30 trials before the report can be written.
  await waitForVerdict(page, 560_000);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Experiments' })
    .click();
  // The two installed releases may be on a later page behind the task records.
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Change history' })
    .click();
  const harness = page.getByRole('button', { name: /^Harness \d/ });
  await harness.click();
  const later = page.getByRole('row').filter({ hasText: /, version ([2-9]|\d\d)/ });
  await expect(later.filter({ hasText: 'Harness build' }).first()).toContainText(
    /Version\s*Before: \d.*After: \d/s,
  );
  await expect(later.filter({ hasText: 'First version' })).toHaveCount(0);

  // The shipped releases have identical settings. Also show a release that added a setting.
  await page.route('**/trail?changed=harness', async (route) => {
    const response = await route.fetch();
    const data: unknown = await response.json();
    if (!data || typeof data !== 'object' || !('entries' in data) || !Array.isArray(data.entries))
      throw new Error('Missing trail entries');
    const entries: unknown[] = data.entries;
    for (const entry of entries) {
      if (
        entry &&
        typeof entry === 'object' &&
        'kind' in entry &&
        entry.kind === 'harness_build' &&
        'number' in entry &&
        entry.number === 2 &&
        'differences' in entry &&
        Array.isArray(entry.differences)
      ) {
        entry.differences.push({
          part: 'harness',
          name: 'settings',
          before: JSON.stringify({ settings: {} }),
          after: JSON.stringify({ settings: { temperature: { support: 'yes' } } }),
        });
      }
    }
    await route.fulfill({ response, json: data });
  });
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await harness.click();
  await expect(later.filter({ hasText: 'Harness build' }).first()).toContainText(
    /Version\s*Before: \d.*Supported settings/s,
  );
  await expect(later.filter({ hasText: 'Harness build' }).first()).not.toContainText(
    /Settings ·|goblet-runner|kind|origin/,
  );
  await expect(later.filter({ hasText: 'First version' })).toHaveCount(0);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Experiments' })
    .click();
  await page.getByRole('link', { name: 'Runs', exact: true }).click();
  const matrix = region(page, 'Run figures');
  await expect(page.getByLabel('Harness', { exact: true })).toContainText('Hermes Agent');
  const header = (config: string) =>
    matrix.getByRole('columnheader').filter({ hasText: name }).filter({ hasText: config });
  await expect(header('House config')).toBeVisible({ timeout: 30000 });
  for (const label of ['Config', 'Model', 'Harness', 'Agent']) {
    const select = page.getByRole('combobox', { name: label, exact: true });
    await select.selectOption({ index: 1 });
    await expect(matrix).toBeVisible();
    await select.selectOption('');
    await expect(header('House config')).toBeVisible();
  }
  await header('House config')
    .getByRole('link', { name: /^Run \d/ })
    .click();
  // One run opens as it was scored, however many versions came after it.
  await expect(page.getByRole('button', { name: 'Original scoring' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const versions = region(page, 'Versions used');
  await expect(versions.getByRole('link', { name: /House config v/ })).toBeVisible();
  await versions.getByText(/Tasks, checks and rubrics/).click();
  await expect(versions.getByRole('link', { name: /Recall 01/ })).toBeVisible();
  await page.getByRole('button', { name: 'Current scoring' }).click();
  await expect(page).toHaveURL(/scoring=current/);
  await page.getByRole('button', { name: 'Original scoring' }).click();
  await expect(page).toHaveURL(/scoring=original/);
  await page.getByRole('link', { name: 'All runs' }).click();
  async function compare(first: string, second: string) {
    for (const label of [first, second]) await header(label).getByRole('checkbox').check();
    await page.getByRole('link', { name: 'Compare runs' }).click();
    await expect(page.getByRole('heading', { name: 'Largest task changes' })).toBeVisible();
  }
  await compare('Second build', 'Second model');
  await expect(page.getByText(/This comparison was not planned/)).toBeVisible();
  await expect(matrix).toContainText('No verdict');
  await expect(page.getByRole('button', { name: 'Plan experiment' })).toBeVisible();
  await page.getByRole('link', { name: 'All runs' }).click();
  await compare('House config', 'Second model');
  await expect(matrix).toContainText('Better');
  for (const label of [
    'Pass rate, interval',
    'Verdict',
    'Cost per trial',
    'Median time',
    'Tokens per trial',
    'By agent',
    'By task',
  ])
    await expect(matrix).toContainText(label);
  await page.getByRole('button', { name: 'Current scoring' }).click();
  await filter(page).getByText('Left out').click();
  await expect(page).toHaveURL(/awaiting-diagnosis=left-out/);
  await expect(page.getByRole('main')).toContainText('+100 points');
  await page.getByRole('link', { name: 'Experiment report' }).click();

  await expect(region(page, 'Hypothesis and setup')).toContainText(
    'The second model passes more often.',
  );
  await expect(region(page, 'Hypothesis and setup')).toContainText('30 trials');
  await expect(region(page, 'Hypothesis and setup')).toContainText(
    /Hermes Agent \S+ × \S+ × memory on/,
  );
  await expect(page.getByRole('region', { name: 'Results', exact: true })).toContainText(
    '+100 points',
  );
  await expect(page.getByRole('region', { name: 'Results', exact: true })).toContainText(
    /Chance if there were no effect\s*1 in \d+.*p-value 0\.\d+/is,
  );
  await expect(region(page, 'Confidence and limitations')).toContainText(
    '10 of 10 planned main tasks compared.',
  );
  await expect(region(page, 'Overrides')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish' })).toBeDisabled();
  const publication = region(page, 'Publication').getByRole('listitem');
  await expect(publication).toHaveText([
    'Experiment completed, with results',
    'Missing. Trials to read, 0 of 2 selected',
    'Missing. Recommendation',
    'Missing. Conclusion',
  ]);
  // A spend with a known total is broken down, and one without is one plain statement.
  await expect(region(page, 'Cost and latency')).toContainText(
    /Experiment spend: \$[\d.]+, (against \$[\d.]+ estimated|not estimated)\. Agents \$|Experiment spend is unknown, because/,
  );
  await page.getByLabel('Recommendation', { exact: true }).fill('Keep the second model');
  await page
    .getByRole('textbox', { name: 'Conclusion', exact: true })
    .fill('It recalled the orders.');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Draft saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Recommendation', exact: true })).toHaveValue(
    'Keep the second model',
  );
  for (let i = 0; i < 2; i++) {
    await page.getByLabel('Trial to add').selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Add trial' }).click();
  }
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Published · version 1')).toBeVisible();
  await expect(region(page, 'Evidence').getByRole('link')).toHaveCount(5);
  await expect(page.getByRole('button', { name: 'Record decision' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Share' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('option').filter({ hasText: 'reviewer@test.example' })).toHaveCount(
    0,
  );
  const recipient = 'decision-maker@test.example';
  const id = await dialog.getByRole('option').filter({ hasText: recipient }).getAttribute('value');
  if (!id) throw new Error('Decision maker missing');
  await dialog.getByLabel('Recipient').selectOption(id);
  await dialog.getByLabel('Message').fill('Read the recall report.');
  await dialog.getByRole('button', { name: 'Send email' }).click();
  await expect(dialog).toContainText('Email sent.', { timeout: 30000 });
  const text = await mailText(recipient, 'Page shared with you');
  expect(text).toContain('Read the recall report.');
  expect(text).not.toContain('Keep the second model');
  expect(text).not.toContain('100 points');
  const url = new URL(text.trim().split(/\s+/).at(-1) ?? '');
  expect(url.pathname).toBe(address + '/report');
  expect(url.searchParams.get('version')).toBe('1');
  expect(url.searchParams.get('awaiting-diagnosis')).toBe('left-out');
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Edit draft' }).click();
  // The draft opens as it was published, with its trials.
  await expect(publication.first()).toBeVisible();
  await expect(region(page, 'Publication')).not.toContainText('Missing');
  await page.getByLabel('Recommendation', { exact: true }).fill('Repeat the experiment');
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Published · version 2')).toBeVisible();
  await page.getByRole('link', { name: 'Version 1', exact: true }).click();
  await expect(region(page, 'Recommendation')).toContainText('Keep the second model');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.goto(url.pathname + url.search);
  await page.getByLabel('Email').fill(recipient);
  await page.getByLabel('Password').fill(process.env['TEST_ACCOUNTS_PASSWORD'] ?? '');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(region(page, 'Recommendation')).toContainText('Keep the second model');
  await expect(page.getByRole('link', { name: 'Edit draft' })).toHaveCount(0);
  await expect(page).toHaveURL(/awaiting-diagnosis=left-out/);
  for (const format of ['JSON', 'CSV']) {
    const downloaded = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download ' + format }).click();
    const file = await downloaded;
    expect(file.suggestedFilename()).toMatch(new RegExp('\\.' + format.toLowerCase() + '$'));
    expect(await file.failure()).toBeNull();
  }
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  for (const title of [
    'Pass rate by run',
    'Pass rate by config and agent',
    'Latest verdicts',
    'Live configs',
    'Pending actions',
  ])
    await expect(region(page, title)).toBeVisible();
  await expect(region(page, 'Pass rate by run')).toContainText(name);
  await expect(region(page, 'Pass rate by config and agent')).toContainText(
    /House config\s*Hermes Agent \S+ × \S+ × memory on/,
  );
  await expect(region(page, 'Latest verdicts')).toContainText(/[+−]?\d+ to [+−]?\d+/);
  await expect(region(page, 'Decision required')).toContainText('Repeat the experiment');
  await page.getByRole('link', { name: 'Review report' }).click();
  await expect(page.getByText('Published · version 2')).toBeVisible();
  const decide = page.getByRole('button', { name: 'Record decision' });
  await page.getByRole('button', { name: /^Keep/ }).click();
  await expect(decide).toBeDisabled();
  await page.getByLabel('Reason', { exact: true }).fill('Consistent recall');
  await decide.click();
  await expect(page.getByRole('link', { name: /in chat and make live/ }).first()).toHaveAttribute(
    'href',
    /config=/,
  );
  await page.emulateMedia({ media: 'print' });
  await expect(
    page
      .locator('a')
      .filter({ hasText: /in chat and make live/ })
      .first(),
  ).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await page.getByRole('button', { name: 'Change decision' }).click();
  await page.getByRole('button', { name: /^Request more evidence/ }).click();
  await page.getByLabel('Reason', { exact: true }).fill('Check other agents');
  await decide.click();
  await expect(page.getByText('Earlier decisions')).toBeVisible();
  await page.reload();
  await expect(region(page, 'Decision')).toContainText(
    /Check other agents.*Earlier decisions.*Consistent recall/s,
  );
  await expect(page.getByRole('link', { name: /in chat and make live/ })).toHaveCount(0);
  await page.goto(url.pathname + url.search);
  await page
    .getByRole('region', { name: 'Results', exact: true })
    .getByRole('link', { name: /\+100 points/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/trials\?.*main=true/);
  await expect(
    page
      .getByRole('main')
      .getByRole('link', { name: /Trial \d/i })
      .first(),
  ).toBeVisible();
});

test('an engineer compares trials, rejects one past diagnosis and accepts another', async ({
  page,
  browser,
}) => {
  await openExperiments(page);
  const name = 'Recall 01, second model only';

  const { address } = await startExperiment(page, 'Compare saved replies', {
    main: [name],
    trialsPerTask: { main: 3, other: 5 },
  });
  await page.goto(address + '/results');
  await waitForVerdict(page);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Dashboard' })
    .click();
  const runs = region(page, 'Pass rate by run');
  await expect(runs.getByRole('group', { name: 'Run colours' })).toContainText('Baseline');
  await page.setViewportSize({ width: 390, height: 844 });
  await runs.locator('.scroll').evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await expect(runs.getByText('50%', { exact: true })).toBeInViewport();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(runs.locator('.neutral').filter({ hasText: 'No verdict' }).last()).toBeVisible();
  await runs.getByRole('link', { name: 'Compare saved replies' }).last().click();
  await region(page, 'Main tasks').getByRole('button', { name }).click();
  const trials = page.getByRole('table', { name: 'Trials of ' + name });
  const notes = ['Use a different model for recall', 'Check the memory settings'];
  for (const [i, note] of notes.entries()) {
    await trials
      .getByRole('row')
      .filter({ hasText: 'Baseline' })
      .getByRole('link', { name: 'Trial ' + String(i + 1), exact: true })
      .click();
    const diagnosis = region(page, 'Diagnosis');
    await diagnosis.getByLabel('Cause').selectOption(i ? 'config' : 'model');
    await diagnosis.getByLabel('Diagnosis note').fill(note);
    await diagnosis.getByRole('button', { name: 'Save diagnosis' }).click();
    await expect(diagnosis).toContainText(note);
    await page.goBack();
  }
  await page.getByRole('button', { name: 'Compare trials' }).click();
  await expect(page.getByRole('heading', { name: 'Trial comparison' })).toBeVisible();
  await expect(page.getByText('First difference', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const cells = page.locator('#first-difference td');
  const bounds = await cells.evaluateAll((els) => els.map((el) => el.getBoundingClientRect()));
  expect(bounds).toHaveLength(2);
  expect(bounds[1]?.top).toBeGreaterThanOrEqual(bounds[0]?.bottom ?? Infinity);
  for (const cell of bounds) expect(cell.right).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(region(page, 'Output: final answer')).toBeVisible();
  await page
    .getByLabel('Compared trial', { exact: true })
    .selectOption({ label: 'Trial 2, Passed' });
  await expect(page.getByRole('link', { name: 'Second model, trial 2' })).toBeVisible();
  await page
    .getByLabel('Baseline trial', { exact: true })
    .selectOption({ label: 'Trial 3, Failed: wrong result' });
  const inReport = region(page, 'Selected trials').getByRole('button', { name: /^Remove / });
  const add = page.getByRole('button', { name: 'Add to report' });
  const baseline = page.getByLabel('Baseline trial', { exact: true });
  const first = await baseline.inputValue();
  const ids = await baseline
    .getByRole('option')
    .evaluateAll((options) => options.map((option) => option.getAttribute('value') ?? ''));
  const [second = '', third = ''] = ids.filter((id) => id !== first);
  const choose = async (id: string) => {
    await baseline.selectOption(id);
    await expect(page).toHaveURL(new RegExp('left=' + id));
  };
  await add.click();
  await expect(inReport).toHaveCount(2);
  await page.goBack();
  // The compared trial is in the report already, so this adds one.
  await choose(second);
  await add.click();
  await expect(inReport).toHaveCount(3);
  await page.goBack();
  await choose(third);
  await add.click();
  await expect(page.getByText(/at most 3 selected trials. This one would have 4/)).toBeVisible();
  await page
    .getByLabel('Baseline trial', { exact: true })
    .selectOption({ label: 'Trial 3, Failed: wrong result' });
  await page.getByRole('link', { name: 'House config, trial 3' }).click();
  const suggestions = region(page, 'Suggested causes and fixes');
  const offer = (i: number) => suggestions.getByRole('article').filter({ hasText: notes[i] ?? '' });
  await expect(offer(1)).toContainText('Suggestion');
  await offer(1).locator('summary').click();
  await expect(offer(1).getByRole('link').first()).toHaveAttribute('href', /trials/);
  const reader = await browser.newPage();
  try {
    await signIn(reader, 'decision maker');
    await expect(reader.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await reader.goto(page.url());
    await expect(region(reader, 'Suggested causes and fixes')).toContainText(
      'Check the memory settings',
    );
    await expect(reader.getByRole('button', { name: /^(Accept|Reject)$/ })).toHaveCount(0);
  } finally {
    await reader.close();
  }
  const diagnosis = region(page, 'Diagnosis');
  await expect(diagnosis.getByLabel('Cause')).toHaveValue('');
  await expect(diagnosis.getByLabel('Diagnosis note')).toHaveValue('');
  await offer(0).getByRole('button', { name: 'Reject', exact: true }).click();
  await offer(0).getByRole('textbox').fill('Model retained the other orders');
  await offer(0).getByRole('button', { name: 'Reject suggestion' }).click();
  await expect(offer(0)).toContainText('Rejected');
  await expect(diagnosis).toContainText('No diagnosis yet');
  await offer(1).getByRole('button', { name: 'Accept', exact: true }).click();
  await offer(1).getByRole('textbox').fill('Memory was disabled');
  await offer(1).getByRole('button', { name: 'Accept suggestion' }).click();
  await expect(diagnosis).toContainText('Memory was disabled');
  await expect(diagnosis).toContainText('Config');
  // Only a trial that awaited its diagnosis is renamed by one.
  await expect(page.locator('.page-head').getByRole('status')).toHaveText('Failed: wrong result');
});

test('an engineer previews a grid and reuses its setup for the same ten tasks', async ({
  page,
}) => {
  await openExperiments(page);
  const { address } = await startExperiment(page, 'Grid experiment', {
    draft: true,
    main: Array.from(
      { length: 10 },
      (_, i) => 'Recall ' + String(i + 1).padStart(2, '0') + ', second model only',
    ),
    trialsPerTask: { main: 1, other: 1 },
  });
  await page.goto(address);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const tabs = page.getByRole('navigation', { name: 'Experiment' });
  await button('Build from grid').click();
  const dialog = page.getByRole('dialog', { name: 'Build from grid' });
  await expect(dialog.getByText('Extra high', { exact: true })).toBeVisible();
  await expect(dialog.getByLabel('deepseek-v4-pro')).toBeChecked();
  await dialog.getByLabel('Step budget').fill('30, 41, -1');
  await expect(dialog).toContainText('Step budget must be above zero');
  await expect(button('Preview grid')).toBeDisabled();
  await dialog.getByLabel('Step budget').fill('30, 41');
  await button('Preview grid').click();
  await expect(dialog).toContainText('20 trials including baseline');
  await expect(dialog).toContainText('Estimated cost');
  await expect(dialog).toContainText('Equal to the baseline');
  await expect(region(page, 'Configs').getByLabel('Label')).toHaveValue('Qwen');
  await button('Apply grid').click();
  await expect(region(page, 'Configs').getByLabel('Label')).toHaveValue('1. deepseek-v4-pro');
  await tabs.getByRole('link', { name: 'Settings' }).click();
  await page.getByLabel('Setup name').fill('Step budgets');
  await button('Save setup').click();
  await expect(page.getByText('Setup saved · Step budgets')).toBeVisible();
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await button('New experiment').click();
  await page.getByLabel('Saved setup').selectOption({ label: 'Step budgets' });
  await page.getByLabel('Name', { exact: true }).fill('Equal outcomes');
  await button('Create draft').click();
  await expect(page.getByLabel('Expected outcome')).toHaveValue('');
  await expect(region(page, 'Configs').getByLabel('Label')).toHaveValue('1. deepseek-v4-pro');
  await page.getByLabel('Expected outcome').fill('More steps have no effect.');
  await button('Save draft').click();
  await button('Lock plan and run').click();
  await expect(region(page, 'Progress')).toContainText('of 10');
  await expect(page.getByRole('main').getByText('Completed', { exact: true }).first()).toBeVisible({
    timeout: 240000,
  });
  await tabs.getByRole('link', { name: 'Results' }).click();
  // A reload before the page has changed would load the Run tab again.
  await expect(page).toHaveURL(/\/results$/);
  await waitForVerdict(page);
  await expect(region(page, 'Verdict')).toContainText('Inconclusive');
  await expect(region(page, 'Follow-up experiment')).toContainText('No gap was observed');
  await page.getByLabel('Gap to detect, points').fill('5');
  await button('Plan follow-up').click();
  await expect(page.getByLabel('Expected outcome')).toHaveValue('More steps have no effect.', {
    timeout: 120000,
  });
  await expect(page.getByLabel('Trials per main task')).toHaveValue('1000');
  await expect(page.getByText(/additional main tasks needed/).first()).toBeVisible();
  await expect(region(page, 'Earlier experiments')).toContainText('Inconclusive');
  const followUp = page.url();
  await page.goto(followUp + '/report');
  await expect(region(page, 'Earlier experiments')).toContainText('Equal outcomes');
  await expect(region(page, 'Earlier experiments')).toContainText('Inconclusive');
  await button('Sign out').click();
  await signIn(page, 'decision maker');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.goto(followUp);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Follow-up');
  await expect(button('Build from grid')).toHaveCount(0);
  await expect(
    region(page, 'Configs').getByRole('row', { name: 'Baseline House config v1' }),
  ).toContainText('Hermes Agent 1.1.1, deepseek-v4-pro, memory on');
  await expect(region(page, 'Configs').getByRole('row').last()).toContainText('Step budget');
  await tabs.getByRole('link', { name: 'Settings' }).click();
  await expect(
    region(page, 'Configs under test').getByRole('row', { name: 'Step budget' }).first(),
  ).toContainText('30');
  await expect(region(page, 'Analysis')).toContainText('Minimum difference');
  await expect(region(page, 'Execution')).toContainText('Retries after platform faults');
  await expect(region(page, 'Execution')).toContainText('Spending cap');
  await expect(button('Save setup')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Project settings' })).toHaveCount(0);
});
