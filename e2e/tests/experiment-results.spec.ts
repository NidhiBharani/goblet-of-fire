import { startExperiment } from '../start-experiment.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseComparisonResult, type ComparisonResult } from '@goblet/contracts';
import { expect, test, type Page } from '@playwright/test';
import { compose } from '../compose.js';
import { resultOf } from '../trial-page.js';

/** Each experiment here is up to 26 real trials. */
test.setTimeout(300_000);

import { filter, openExperiments, region, waitForVerdict } from '../results-page.js';
/** The value beside a name on the verdict card. */
const figure = (page: Page, name: string) =>
  region(page, 'Verdict')
    .locator('dl > div')
    .filter({ has: page.getByRole('term').filter({ hasText: name }) })
    .getByRole('definition');
function comparisonPlan(page: Page, name: string) {
  return startExperiment(page, name, {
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
  });
}
// These two readers only change their page's filter. The rescoring test owns a different run.
let readOnly: ReturnType<typeof comparisonPlan> | undefined;
async function readComparison(page: Page) {
  await openExperiments(page);
  readOnly ??= comparisonPlan(page, 'Verdict');
  const { address } = await readOnly;
  await page.goto(address + '/results');
  await waitForVerdict(page);
  return address;
}
test('a running experiment hides verdicts and shows pending trials', async ({ page }) => {
  await openExperiments(page);
  // Nothing takes the trials yet.
  compose('pause', 'orchestrator');
  try {
    const { address } = await comparisonPlan(page, 'Pending results');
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
    expect((await page.request.post('/api' + address + '/cancel')).ok()).toBe(true);
  } finally {
    compose('unpause', 'orchestrator');
  }
});
test('the recorded verdict shows its figures, analysis conditions and spending', async ({
  page,
}) => {
  await readComparison(page);
  const comparison = page.getByRole('group', { name: 'Compared config' }).getByRole('button');
  await expect(comparison).toHaveText(/Mistral 5 Nano\s*Better\s*\+90\.9\s*points/);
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
  await expect(figure(page, 'Mistral 5 Nano')).toHaveText('90.9%');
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
  const nano = costs.getByRole('row').filter({ hasText: 'Mistral 5 Nano' });
  await expect(nano).toContainText('90.9%');
  await expect(costs).toContainText('No passed trial');
  await expect(costs).toContainText('agent cost only');
  await expect(nano.locator('td .muted')).toHaveCount(3);
  await expect(nano.getByText('Unknown', { exact: true })).toHaveCount(2);
  const spend = region(page, 'Estimated and actual spend');
  await expect(spend).toContainText('/ 1,000,000');
  await expect(spend).not.toContainText(/\d\.\d+ × \$/);
  await expect(spend).toContainText('Incomplete');
  const grid = region(page, 'Results by what a task measures');
  await expect(grid).toContainText('Control');
  await expect(grid).toContainText('No verdict');
  await expect(grid).toContainText('90.9%');
  await expect(spend.getByRole('row').filter({ hasText: 'Retries' })).toContainText(
    'Not estimated',
  );
  await expect(spend.getByRole('row').filter({ hasText: 'Judge' })).toContainText('None');
});
test('leaving out trials awaiting diagnosis survives drill-down, reload and navigation', async ({
  page,
}) => {
  const address = await readComparison(page);
  const verdict = region(page, 'Verdict');
  const nano = region(page, 'Cost and latency')
    .getByRole('row')
    .filter({ hasText: 'Mistral 5 Nano' });
  const grid = region(page, 'Results by what a task measures');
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
  await expect(figure(page, 'Mistral 5 Nano')).toHaveText('100%');
  await expect(figure(page, 'Failed trials')).toContainText('10 of 10 → 0 of 10');
  await expect(verdict).toContainText(
    '2 trials awaiting diagnosis are left out. The recorded verdict counts them as failures: Better.',
  );

  await expect(nano.getByRole('cell').first()).toContainText('100%');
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
  await expect(figure(page, 'Mistral 5 Nano')).toHaveText('100%');
  await counted.click();
  await expect(figure(page, 'Mistral 5 Nano')).toHaveText('90.9%');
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
  await expect(figure(page, 'Mistral 5 Nano')).toHaveText('100%');
});
test('making a rescore official keeps recorded and revised evidence separate', async ({ page }) => {
  await openExperiments(page);
  const { address } = await startExperiment(page, 'Rescore', {
    main: ['Recall 01, second model only', 'Slow check'],
    trialsPerTask: { main: 1, other: 5 },
  });
  await page.goto(address + '/results?awaiting-diagnosis=left-out');
  await waitForVerdict(page);
  const tabs = page.getByRole('navigation', { name: 'Experiment' });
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
  await page.locator('.crumb').getByRole('link', { name: 'Rescore' }).click();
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
  // Everything at its default but the spending cap, with one main task.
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
    /Changed from the defaults\s*Tasks used\s*1 of \d+, default all \d+\s*Spending cap\s*1,000,000 tokens, default none\s*Scoring\s*\d+ of \d+ trials scored/,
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
        '6% of the trials of Mistral 5 Nano have no score (6 of 100), over the maximum of 5%.',
        'Run the trials that were not scored again.',
      ],
    ],
    [
      'a verdict that would flip',
      [
        'No verdict',
        'Counting the missing trials as failures would remove the evidence for Better.',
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
  await expect(page.getByRole('main')).not.toContainText(/inconclusive/i);
  await expect(verdict).toContainText('A difference of up to 20 points could still be hidden.');
  // The sample size planner itself answers, for the pass rates shown and the size of this experiment.
  await expect(region(page, 'Follow-up experiment')).toContainText(
    /Detecting the observed gap of [\d.]+ points requires [\d,]+ main tasks, at 5 trials per main task\. This experiment has 1\./,
    { timeout: 60_000 },
  );
});

test('all three harnesses of one task stay together through a trial link and reload', async ({
  page,
}) => {
  await openExperiments(page);
  const name = 'Order total';
  const { address } = await startExperiment(page, 'Harness comparison', {
    main: [name],
    compareHarnesses: true,
    baselinePrice: { inputUsdPerMillion: 1, outputUsdPerMillion: 1 },
  });
  await page.goto(address + '/results');
  await waitForVerdict(page);
  await expect(region(page, 'Verdict')).toContainText('Only 1 main task was compared');
  const grid = region(page, 'Results by what a task measures');
  await expect(grid).toContainText('Control');
  await expect(grid).toContainText('1 task');
  await grid.getByLabel('Measure').selectOption('cost_per_trial_usd');
  await grid.getByRole('button', { name: /By what a task measures/i }).click();
  const main = region(page, 'Main tasks');
  await main.getByRole('button', { name }).click();
  const file = page
    .getByRole('group', { name: 'Compared config' })
    .getByRole('button', { name: /File analysis/ });
  await file.click();
  await expect(file).toHaveAttribute('aria-pressed', 'true');
  const selection = page.url();
  const configs = main.getByRole('table', { name: 'Configs for ' + name });
  await expect(configs.getByRole('rowheader')).toHaveText([
    /House model v1.*House harness v1/,
    /Focused business v1/,
    /File analysis v1/,
  ]);
  await expect(configs).toContainText('House harness v1');
  await expect(configs).toContainText('Focused business v1');
  await expect(configs).toContainText('File analysis v1');
  await expect(configs.getByText('5 of 5', { exact: true })).toHaveCount(3);
  await expect(configs.getByText('5,050', { exact: true })).toHaveCount(3);
  await expect(configs.getByText('$0.00505', { exact: true })).toHaveCount(3);
  const trials = main.getByRole('table', { name: 'Trials of ' + name });
  await expect(trials.getByRole('link')).toHaveCount(15);
  const link = trials
    .getByRole('row')
    .filter({ hasText: 'File analysis' })
    .getByRole('link', { name: 'Trial 5' });
  const shared = await link.getAttribute('href');
  if (!shared) throw new Error('Missing trial link');
  await page.goto(shared);
  await expect(region(page, 'Versions')).toContainText('File analysis v1');
  await expect(region(page, 'Final answer')).toContainText('The total is 42.');
  await expect(region(page, 'Grader results')).toContainText('Total stated');
  await expect(region(page, 'Timeline')).toContainText('Model call');
  await page.locator('.crumb').getByRole('link', { name: 'Harness comparison' }).click();
  await expect(page).toHaveURL(selection);
  await expect(configs).toBeVisible();
  await page.reload();
  await expect(file).toHaveAttribute('aria-pressed', 'true');
  await expect(configs).toBeVisible();
  await expect(grid.getByLabel('Measure')).toHaveValue('cost_per_trial_usd');
  await expect(grid.getByRole('rowheader', { name: /Control/ })).toBeVisible();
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
    'harness build, temperature, thinking effort, max output tokens, proxy timeout (seconds), step budget, token budget',
  );
  await expect(region(page, 'Results by grader')).toContainText('Final answer matches');
  await page.getByRole('button', { name: 'Exploratory comparison' }).click();
  const pair = region(page, 'Exploratory comparison');
  await expect(pair).toContainText('New build against Mistral 5 Nano');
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
  const matrix = region(page, 'Task matrix');
  await matrix.getByLabel('Matrix task').selectOption({ label: 'Slow check' });
  await expect(matrix.getByText('No pass rate', { exact: true })).toHaveCount(3);
  await expect(matrix.getByText('1 not scored', { exact: true })).toHaveCount(3);
  await matrix
    .getByRole('button', { name: /Trials and settings/ })
    .first()
    .click();
  const detail = page.getByRole('dialog', { name: 'Trials and settings' });
  await expect(detail).toContainText('Failed: awaiting diagnosis');
  await expect(detail).toContainText('Left out');
  await expect(detail.getByRole('link', { name: 'Trial 1 and trace' })).toHaveAttribute(
    'href',
    /awaiting-diagnosis=left-out.*#trace/,
  );
});

test('a third planned pair retains its reference in results, trials and the report', async ({
  page,
}) => {
  await openExperiments(page);
  const { address, comparedId } = await startExperiment(page, 'Three planned comparisons', {
    main: ['Recall 01, second model only'],
    compareSecondBuild: true,
    trialsPerTask: { main: 1, other: 1 },
  });
  await page.goto(address + '/results');
  await waitForVerdict(page, 60_000);
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  const summary = page.getByRole('row').filter({ hasText: 'Three planned comparisons' });
  const comparisons = summary.getByRole('link', { name: '3 comparisons', exact: true });
  await expect(comparisons).toBeVisible();
  await expect(summary).not.toContainText('New build against Mistral 5 Nano');
  expect(await summary.evaluate((row) => row.getBoundingClientRect().height)).toBeLessThan(80);
  await comparisons.click();
  const extra = page
    .getByRole('group', { name: 'Compared config' })
    .getByRole('button', { name: /New build against Mistral 5 Nano/ });
  await expect(extra).toBeVisible();
  await extra.click();
  await expect(page).toHaveURL(/reference=/);
  const url = new URL(page.url());
  expect(url.searchParams.get('reference')).toBe(comparedId);
  const pair = [comparedId, url.searchParams.get('config')].join(',');
  await page.reload();
  await expect(extra).toHaveAttribute('aria-pressed', 'true');
  const verdict = region(page, 'Verdict');
  await expect(verdict).toContainText('New build against Mistral 5 Nano');
  await expect(verdict).toContainText('Harness version, model');
  await expect(page.getByRole('button', { name: 'Exploratory comparison' })).toHaveCount(0);
  const evidence = region(page, 'Main tasks').getByRole('link', { name: '−100' });
  expect(
    new URL((await evidence.getAttribute('href')) ?? '', page.url()).searchParams.get('pair'),
  ).toBe(pair);
  await page
    .getByRole('navigation', { name: 'Experiment' })
    .getByRole('link', { name: 'Report', exact: true })
    .click();
  const section = region(page, 'New build against Mistral 5 Nano');
  const reportEvidence = section.getByRole('link', { name: '−100 points' });
  expect(
    new URL((await reportEvidence.getAttribute('href')) ?? '', page.url()).searchParams.get('pair'),
  ).toBe(pair);
});
