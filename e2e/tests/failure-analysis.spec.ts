import { startExperiment } from '../start-experiment.js';
import { z } from 'zod';
import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';
import { resultOf } from '../trial-page.js';
import { filter, openExperiments, region, waitForVerdict } from '../results-page.js';
import { assignJudge } from '../project-setup.js';
test.setTimeout(300_000);
test('a Reviewer inspects and corrects an Oracle diagnosis without opening experiments', async ({
  page,
  browser,
}) => {
  await openExperiments(page);
  const name = 'Wrong answer';
  const { address } = await startExperiment(page, 'Oracle diagnoses', {
    main: [name],
    trialsPerTask: { main: 1, other: 1 },
  });
  await page.goto(address + '/results');
  await waitForVerdict(page);
  await region(page, 'Main tasks').getByRole('button', { name }).click();
  await page
    .getByRole('table', { name: 'Trials of ' + name })
    .getByRole('link', { name: 'Trial 1', exact: true })
    .first()
    .click();
  await expect(resultOf(page)).toHaveText('Failed: wrong result');
  const path = new URL(page.url()).pathname;
  const response = await page.request.post('/api' + path + '/oracle-diagnoses', {
    data: { cause: 'platform', note: 'The test environment failed.' },
  });
  expect(response.status()).toBe(201);
  const reader = await browser.newPage();
  try {
    await signIn(reader, 'reviewer');
    const nav = reader.getByRole('navigation', { name: 'Main' });
    await expect(nav.getByRole('link', { name: 'Experiments' })).toHaveCount(0);
    await nav.getByRole('link', { name: 'Diagnoses' }).click();
    const row = region(reader, 'Failed trials')
      .getByRole('row')
      .filter({ hasText: name })
      .filter({ hasText: 'Oracle' });
    await expect(row).toContainText('Not scored: platform fault');
    await row.getByRole('link').click();
    await expect(region(reader, 'Timeline')).toBeVisible();
    await expect(reader.getByRole('link', { name: 'Full trial' })).toHaveCount(0);
    const diagnosis = region(reader, 'Diagnosis');
    await expect(diagnosis).toContainText('The test environment failed.');
    await diagnosis.getByLabel('Cause').selectOption('model');
    await diagnosis.getByLabel('Diagnosis note').fill('The check ran and the reply was incorrect.');
    await diagnosis.getByRole('button', { name: 'Save diagnosis' }).click();
    await expect(diagnosis.getByRole('listitem')).toHaveText([/Human/, /Oracle/]);
    await expect(reader.locator('.page-head')).toContainText('Failed: wrong result');
  } finally {
    await reader.close();
  }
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
  // The filter of the page before is there until this one has loaded.
  await expect(page).toHaveURL(/\/failures/);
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
  await expect(others).toHaveText([/Baseline\s*0 of 1 passed/, /Mistral 5 Nano\s*1 of 1 passed/]);
  await expect(others.first().getByRole('link')).toHaveAttribute('aria-current', 'page');
  await expect(others.last().getByRole('link', { name: 'Trial 1, Passed' })).toBeVisible();
  await page.getByRole('link', { name: 'Compare with passing trial' }).click();
  await expect(page.getByRole('heading', { name: 'Trial comparison' })).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'House model v1 / House harness v1, trial 1' }),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Second model v1 / House harness v1, trial 1' }),
  ).toBeVisible();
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
  await dialog.getByLabel('Model config version').selectOption('Second model v1');
  await dialog.getByLabel('Harness config version').selectOption('House harness v1');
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
  await assignJudge(page, 'default_model');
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
  // As after a run where the time limit cut off some model calls.
  await page.route(
    '**/dashboard?*',
    async (route) => {
      const response = await route.fetch();
      const json = {
        ...z.looseObject({}).parse(await response.json()),
        costPerTrial: { value: 0.0018, period: '', estimatedFrom: { calls: 104, priced: 102 } },
        traceCost: { calls: 208, priced: 204, tokens: 1000, usd: 0.4 },
      };
      await route.fulfill({ response, json });
    },
    { times: 1 },
  );
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Dashboard' })
    .click();
  await expect(page.getByText('≥ $0.0018')).toBeVisible();
  await expect(page.getByText('The cost of 2 of 104 calls is not known')).toBeVisible();
  const runs = region(page, 'Pass rate by run');
  await expect(runs.getByRole('group', { name: 'Run colours' })).toContainText('Baseline');
  await page.setViewportSize({ width: 390, height: 844 });
  await runs.locator('.scroll').evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  // The scale stays beside the last run. The page itself may be long above the chart.
  await runs.locator('.scroll').scrollIntoViewIfNeeded();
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
  await expect(
    page.getByRole('link', { name: 'Second model v1 / House harness v1, trial 2' }),
  ).toBeVisible();
  await page
    .getByLabel('Baseline trial', { exact: true })
    .selectOption({ label: 'Trial 3, Failed: wrong result' });
  const inReport = region(page, 'Selected trials').getByRole('button', { name: /^Remove / });
  const add = page.getByRole('button', { name: 'Add to report' });
  const baseline = page.getByLabel('Baseline trial', { exact: true });
  // The page reads both trials again after a choice, and shows no options until then.
  await expect(
    page.getByRole('link', { name: 'House model v1 / House harness v1, trial 3' }),
  ).toBeVisible();
  await expect(baseline.getByRole('option')).toHaveCount(3);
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
  await page.getByRole('link', { name: 'House model v1 / House harness v1, trial 3' }).click();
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
