import { mailText } from '../mail.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseComparisonResult, type ComparisonResult } from '@goblet/contracts';
import { expect, test, type Page } from '@playwright/test';
import { compose } from '../compose.js';
import { signIn } from '../sign-in.js';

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

/** An entry of the API's lists of configs and of tasks, as far as it is read here. */
interface Named {
  versionId: string;
  name: string;
  agent?: { id: string };
}

function isNamedList(answer: unknown): answer is Named[] {
  return (
    Array.isArray(answer) && answer.every((one: object) => 'versionId' in one && 'name' in one)
  );
}

function hasId(answer: unknown): answer is { id: string } {
  return typeof answer === 'object' && answer !== null && 'id' in answer;
}

/** Plans an experiment of the House config and the Second model through the API, and starts it. */
async function startExperiment(
  page: Page,
  name: string,
  {
    main,
    other = [],
    draft = false,
    secondBuild = false,
    ...settings
  }: {
    main: string[];
    other?: string[];
    draft?: boolean;
    secondBuild?: boolean;
    trialsPerTask?: object;
    analysis?: object;
  },
): Promise<{ address: string; baselineId: string; comparedId: string }> {
  const project = /\/projects\/[^/]+/.exec(page.url())?.[0] ?? '';
  const call = async (method: string, path: string, data?: object): Promise<unknown> => {
    const answer = await page.request.fetch(`/api${project}/${path}`, {
      method,
      ...(data ? { data } : {}),
    });
    expect(answer.ok(), await answer.text()).toBe(true);
    return answer.json();
  };
  const find = async (kind: 'configs' | 'tasks', names: string[]): Promise<Named[]> => {
    const all = await call('GET', kind);
    if (!isNamedList(all)) throw new Error(`The API answered no list of ${kind}`);
    const found = all.filter((one) => names.includes(one.name));
    expect(found).toHaveLength(names.length);
    return found;
  };
  const tasks = await find('tasks', [...main, ...other]);
  const [baselineId = '', comparedId = ''] = [
    ...(await find('configs', ['House config'])),
    ...(await find('configs', ['Second model'])),
  ].map(({ versionId }) => versionId);
  const compared = [{ configVersionId: comparedId, label: 'Qwen' }];
  if (secondBuild) {
    const [build] = await find('configs', ['Second build']);
    if (!build) throw new Error('Missing build');
    compared.push({ configVersionId: build.versionId, label: 'New build' });
  }
  const made = await call('POST', 'experiments', { name });
  if (!hasId(made)) throw new Error('The API made no experiment');
  const { id } = made;
  await call('PUT', `experiments/${id}`, {
    name,
    plan: {
      baselineId,
      compared,
      hypothesis: 'The second model passes more often.',
      agentIds: [...new Set(tasks.map(({ agent }) => agent?.id))],
      tasks: tasks.map(({ versionId, name }) => ({
        taskVersionId: versionId,
        main: main.includes(name),
      })),
      trialsPerTask: { main: 5, other: 5 },
      execution: { spendingCap: { unit: 'tokens', amount: 1_000_000 } },
      ...settings,
    },
  });
  if (!draft) await call('POST', `experiments/${id}/start`, {});
  return { address: `${project}/experiments/${id}`, baselineId, comparedId };
}

async function openExperiments(page: Page): Promise<void> {
  await signIn(page, 'engineer');
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Experiments' })).toBeVisible();
}

async function waitForVerdict(page: Page): Promise<void> {
  await expect(async () => {
    await page.reload();
    await expect(region(page, 'Verdict')).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 280_000 });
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
  } finally {
    compose('unpause', 'orchestrator');
  }
  await waitForVerdict(page);

  const comparison = page.getByRole('group', { name: 'Compared config' }).getByRole('button');
  await expect(comparison).toHaveText(/Qwen\s*Better\s*\+90\.9\s*points/);
  const verdict = region(page, 'Verdict');
  await expect(verdict).toContainText('Better');
  // Ten differences of +1 and one of 0: p = 4 / 2^11, and one comparison corrects nothing.
  await expect(figure(page, 'Change')).toHaveText('+90.9 points');
  await expect(figure(page, '90% interval')).toHaveText(/^\+\d+(\.\d)? to \+100 points$/);
  await expect(figure(page, 'Raw p-value')).toHaveText('0.00195');
  await expect(figure(page, 'Corrected p-value')).toHaveText('0.00195');
  await expect(figure(page, 'Failed trials')).toContainText('11 of 11 → 1 of 11');
  await expect(figure(page, 'Failed trials')).toContainText('11 times fewer');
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
  await expect(spend).toContainText('/ 1000000');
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
  await page.getByRole('link', { name: 'Verdict results' }).click();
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
  const row = page.getByRole('row').filter({ hasText: 'Verdict' }).filter({ hasText: 'Engineer' });
  await expect(row).toContainText('Better');
  await leftOut.click();
  await expect(row).toContainText('Left out · 2 awaiting diagnosis');
  await row.getByRole('link').click();
  await expect(figure(page, 'Qwen')).toHaveText('100%');
  await tabs.getByRole('link', { name: 'Validity' }).click();
  const versions = region(page, 'Score versions');
  await versions.getByLabel('Rescoring reason').fill('Remove a timing dependency');
  await versions.getByLabel('Leave out Slow check', { exact: true }).check();
  await versions.getByLabel('Reason to leave out Slow check').fill('Check did not finish');
  await versions.getByRole('button', { name: 'Estimate rescoring cost' }).click();
  await expect(versions).toContainText('0 calls');
  await versions.getByRole('button', { name: 'Rescore saved replies' }).click();
  await versions.getByRole('button', { name: 'Make version 2 official' }).click({ timeout: 90000 });
  await expect(versions).toContainText('Version 2 · Official');
  await tabs.getByRole('link', { name: 'Results' }).click();
  await expect(page.getByText('Official score version 2')).toBeVisible();
  await expect(page.getByText('Left out · Slow check · Check did not finish')).toBeVisible();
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
  // Everything at its default, with the one task of its agent.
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
    'This experiment ran on the defaults.',
  );
  await expect(filter(page)).toHaveText('Awaiting diagnosis: none');
  await expect(filter(page).getByRole('button')).toHaveCount(0);

  // The cases that would take many more trials, or cannot happen yet, are the contract's examples.
  let shown: ComparisonResult;
  await page.route('**/api/projects/*/experiments/*/results', async (route) => {
    const json = {
      state: 'worked out',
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

  shown = readExample('worse, and inconclusive', { 'opencode-v2': comparedId });
  await page.reload();
  await page.getByRole('group', { name: 'Compared config' }).getByRole('button').last().click();
  await expect(verdict).toContainText('Inconclusive');
  await expect(verdict).toContainText('A difference of up to 20 points could still be hidden.');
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
  const shop = page.getByLabel('Shop assistant · Qwen');
  await expect(shop).toBeVisible();
  await expect(page.getByLabel('Code helper · Qwen')).toHaveCount(0);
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

test('an engineer compares runs, publishes evidence and shares that version with a decision maker', async ({
  page,
}) => {
  test.setTimeout(420_000);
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
  await waitForVerdict(page);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Experiments' })
    .click();
  await page.getByRole('link', { name: 'Runs', exact: true }).click();
  const matrix = region(page, 'Run figures');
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
  const versions = region(page, 'Versions used');
  await expect(versions.getByRole('link', { name: /House config v/ })).toBeVisible();
  await versions.getByText(/Tasks, checks and rubrics/).click();
  await expect(versions.getByRole('link', { name: /Recall 01/ })).toBeVisible();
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
  await expect(region(page, 'Results')).toContainText('+100 points');
  await expect(region(page, 'Confidence and limitations')).toContainText('10 main tasks decide');
  await expect(region(page, 'Overrides')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish' })).toBeDisabled();
  await page.getByLabel('Recommendation', { exact: true }).fill('Keep the second model');
  await page.getByLabel('Conclusion', { exact: true }).fill('It recalled the orders.');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Draft saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Recommendation', { exact: true })).toHaveValue(
    'Keep the second model',
  );
  for (let i = 0; i < 2; i++) {
    await page.getByLabel('Trial to add').selectOption({ index: 1 });
    await page.getByRole('button', { name: 'Add trial' }).click();
  }
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Published · version 1')).toBeVisible();
  await expect(region(page, 'Evidence').getByRole('link')).toHaveCount(3);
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
  await expect(filter(page).getByRole('button', { name: 'Left out' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  for (const format of ['JSON', 'CSV']) {
    const downloaded = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download ' + format }).click();
    const file = await downloaded;
    expect(file.suggestedFilename()).toMatch(new RegExp('\\.' + format.toLowerCase() + '$'));
    expect(await file.failure()).toBeNull();
  }
  await region(page, 'Results')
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
