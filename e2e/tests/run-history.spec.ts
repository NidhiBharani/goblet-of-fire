import { primaryLabel } from '../adapter-fixtures.js';
import { startExperiment } from '../start-experiment.js';
import { expect, test } from '@playwright/test';
import { filter, openExperiments, region, waitForVerdict } from '../results-page.js';
test('the trail distinguishes a harness release from a change to its supported settings', async ({
  page,
}) => {
  await openExperiments(page);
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
});
test('run comparisons show the locked versions, filters and report for a planned pair', async ({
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
  await page.getByRole('link', { name: 'Runs', exact: true }).click();
  const matrix = region(page, 'Run figures');
  await expect(page.getByLabel('Harness', { exact: true })).toContainText(primaryLabel);
  const header = (config: string) =>
    matrix.getByRole('columnheader').filter({ hasText: name }).filter({ hasText: config });
  await expect(header('House model v1 / House harness v1')).toBeVisible({ timeout: 30000 });
  await expect(
    header('House model v1 / House harness v1').getByRole('link', {
      name: 'House model v1',
      exact: true,
    }),
  ).toHaveAttribute('href', /model-configs\/[\da-f-]+\/[\da-f-]+$/);
  for (const label of ['Config', 'Model', 'Harness']) {
    const select = page.getByRole('combobox', { name: label, exact: true });
    await select.selectOption({ index: 1 });
    await expect(matrix).toBeVisible();
    await select.selectOption('');
    await expect(header('House model v1 / House harness v1')).toBeVisible();
  }
  await header('House model v1 / House harness v1')
    .getByRole('link', { name: /^Run \d/ })
    .click();
  // One run opens as it was scored, however many versions came after it.
  await expect(page.getByRole('button', { name: 'Original scoring' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const versions = region(page, 'Versions used');
  await expect(versions.getByRole('link', { name: 'House model v1' })).toBeVisible();
  await versions.getByText(/Tasks, checks and rubrics/).click();
  await expect(versions.getByRole('link', { name: 'House harness v1' })).toBeVisible();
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
  await compare('House model v1 / House harness v1', 'Second model');
  await expect(matrix).toContainText('Better');
  for (const label of [
    'Pass rate, interval',
    'Verdict',
    'Cost per trial',
    'Median time',
    'Tokens per trial',
    'House harness v1',
    'Task set',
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
  await expect(page.getByRole('region', { name: 'Results', exact: true })).toContainText(
    '+100 points',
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
});
