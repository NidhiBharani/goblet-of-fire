import { primaryBuild } from '../adapter-fixtures.js';
import { recallTasks, startExperiment } from '../start-experiment.js';
import { expect, test } from '@playwright/test';
import { z } from 'zod';
import { mailIds, mailText } from '../mail.js';
import { signIn } from '../sign-in.js';
import { openExperiments, region, waitForVerdict } from '../results-page.js';
import { answer, withId } from '../answers.js';
test('an Engineer publishes two versions and shares the first with a Decision maker', async ({
  page,
}) => {
  test.setTimeout(720_000);
  await openExperiments(page);
  const { address } = await startExperiment(page, 'Shared evidence', {
    stepBudgets: [12, 12],
    main: ['Recall 01, second model only', 'Recall 02, second model only'],
    trialsPerTask: { main: 1, other: 1 },
  });
  await page.goto(address + '/results');
  await waitForVerdict(page, 560_000);
  // The page reads the experiment just before it ends, and its results just after.
  await page.route(
    '**/api' + address,
    async (route) => {
      const response = await route.fetch();
      const json = { ...z.looseObject({}).parse(await response.json()), state: 'running' };
      await route.fulfill({ response, json });
    },
    { times: 1 },
  );
  await page.reload();
  const matrix = region(page, 'Task matrix');
  await expect(matrix).toContainText('4 combinations shown');
  await expect(matrix).toContainText('2 distinct runs · 2 trials');
  await expect(matrix).toContainText('Equivalent');
  await matrix.getByLabel('Rows', { exact: true }).selectOption('stepBudget');
  await matrix.getByLabel('Columns', { exact: true }).selectOption('harnessConfigVersionId');
  await matrix.getByLabel('Filter model config').selectOption({ label: 'Second model v1' });
  await matrix.getByLabel('Matrix task').selectOption({ label: 'Recall 02, second model only' });
  await expect(matrix).toContainText('2 combinations shown');
  // Equal step budgets share a run but each combination keeps its own row and controls.
  const trialButtons = matrix.getByRole('button', { name: /Trials and settings/ });
  await expect(
    matrix
      .getByRole('row')
      .filter({ has: page.getByRole('button', { name: /Trials and settings/ }) }),
  ).toHaveCount(2);
  await expect(trialButtons).toHaveCount(2);
  await expect(matrix).toContainText('1 distinct run · 1 trial');
  await expect(matrix).toContainText('100%');
  await expect(matrix).toContainText('1 of 1 scored');
  await expect(matrix).toContainText('Cost');
  await expect(matrix).toContainText('Latency');
  await expect(matrix).toContainText('Tokens');
  await trialButtons.last().click();
  const cell = page.getByRole('dialog', { name: 'Trials and settings' });
  await expect(cell).toContainText('Recall 02, second model only');
  await expect(cell).toContainText('Equivalent');
  await expect(cell.getByRole('link', { name: 'Second model v1' })).toHaveAttribute(
    'href',
    /model-configs\/[\da-f-]+\/[\da-f-]+$/,
  );
  await expect(cell).toContainText(/Step budget.*30.*12/s);
  await cell.getByRole('button', { name: 'Save evaluated settings' }).click();
  await cell.getByLabel('Save model config').check();
  await cell.getByLabel('Model config name').fill('Recall model');
  await cell.getByLabel('Save harness config').check();
  await cell.getByLabel('Harness config name').fill('Recall harness');
  await cell.getByLabel('Reason').fill('One scored trial per task');
  await cell.getByRole('button', { name: 'Save to library' }).click();
  const savedHarness = cell.getByRole('link', { name: 'Recall harness v1' });
  await expect(savedHarness).toHaveAttribute('href', /harness-configs\/[\da-f-]+\/[\da-f-]+$/);
  await expect(cell.getByRole('link', { name: 'Recall model v1' })).toBeVisible();
  const savedId = (await savedHarness.getAttribute('href'))?.split('/').at(-1);
  if (!savedId) throw Error('Expected an exact saved harness version');
  await cell.getByRole('link', { name: 'Trial 1 and trace' }).click();
  await expect(region(page, 'Timeline')).toContainText('Model call');
  await expect(
    region(page, 'Versions').getByRole('link', { name: 'House harness v1' }),
  ).toBeVisible();
  await expect(region(page, 'Versions')).toContainText(/Step budget.*30.*12/s);
  await expect(
    page.getByRole('link', { name: 'Recall 02, second model only' }).first(),
  ).toBeVisible();
  await page.goto(address + '/report?awaiting-diagnosis=left-out');
  const publication = region(page, 'Publication').getByRole('listitem');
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
  const earlier = await mailIds(recipient, 'Page shared with you');
  await dialog.getByRole('button', { name: 'Send email' }).click();
  await expect(dialog).toContainText('Email sent.', { timeout: 30000 });
  const text = await mailText(recipient, 'Page shared with you', earlier);
  expect(text).toContain('Read the recall report.');
  expect(text).not.toContain('Keep the second model');
  expect(text).not.toContain('100 points');
  const url = new URL(text.trim().split(/\s+/).at(-1) ?? '');
  expect(url.pathname).toBe(address + '/report');
  expect(url.searchParams.get('version')).toBe('1');
  expect(url.searchParams.get('awaiting-diagnosis')).toBe('left-out');
  await page.keyboard.press('Escape');
  // The draft has nothing new, so the tab opens what was published.
  const tab = (name: string) =>
    page.getByRole('navigation', { name: 'Experiment' }).getByRole('link', { name, exact: true });
  await tab('Results').click();
  await expect(region(page, 'Verdict')).toBeVisible();
  await tab('Report').click();
  await expect(page.getByText('Published · version 1')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Share' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Edit draft' }).click();
  // The draft opens as it was published, with its trials.
  await expect(publication.first()).toBeVisible();
  await expect(page.getByText('No changes since version 1')).toBeVisible();
  await expect(publication.filter({ hasText: 'Missing' })).toHaveText([
    'Missing. Changes since version 1',
  ]);
  await expect(page.getByRole('button', { name: 'Publish' })).toBeDisabled();
  await page.getByLabel('Recommendation', { exact: true }).fill('Repeat the experiment');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Draft saved.')).toBeVisible();
  await tab('Results').click();
  await expect(region(page, 'Verdict')).toBeVisible();
  await tab('Report').click();
  await expect(page.getByLabel('Recommendation', { exact: true })).toHaveValue(
    'Repeat the experiment',
  );
  await expect(region(page, 'Publication')).toContainText('Changed since version 1');
  await expect(region(page, 'Publication')).not.toContainText('Missing');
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
  await expect(
    region(page, 'Decision').getByRole('link', { name: /Try .*in Playground/ }),
  ).toHaveCount(2);
  await expect(
    region(page, 'Decision').getByRole('link', { name: /Try House model v1 .*in Playground/ }),
  ).toHaveAttribute('href', new RegExp('harnessConfigVersionId=' + savedId + '$'));
  await expect(page).toHaveURL(/awaiting-diagnosis=left-out/);
  const setup = region(page, 'Hypothesis and setup');
  await setup.getByText('Task versions').click();
  await expect(setup).toContainText(/Step budget.*30.*12/s);
  await expect(setup.getByRole('link', { name: /Recall 01.*v1/ })).toHaveAttribute(
    'href',
    /tasks\/[\da-f-]+$/,
  );
  await expect(setup.getByRole('table')).toContainText('2 configs');
  await expect(setup.getByRole('link', { name: 'House model v1' })).toHaveAttribute(
    'href',
    /model-configs\/[\da-f-]+\/[\da-f-]+$/,
  );
  await expect(region(page, 'Evidence').getByRole('link').first()).toHaveAttribute(
    'href',
    /scoring=recorded&scoreVersion=1/,
  );
  for (const format of ['JSON', 'CSV']) {
    await expect(page.getByRole('link', { name: 'Download ' + format })).toHaveAttribute(
      'href',
      /scoring=original/,
    );
    const downloaded = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download ' + format }).click();
    const file = await downloaded;
    expect(file.suggestedFilename()).toMatch(new RegExp('\\.' + format.toLowerCase() + '$'));
    expect(await file.failure()).toBeNull();
  }
});

test('a Decision maker records and revises a decision and reads the earlier evidence', async ({
  page,
}) => {
  test.setTimeout(720_000);
  await openExperiments(page);
  const build = primaryBuild.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const name = 'Decision evidence';
  const { address, comparedPair } = await startExperiment(page, name, {
    main: recallTasks(10),
    trialsPerTask: { main: 1, other: 1 },
  });
  await page.goto(address + '/results');
  await waitForVerdict(page, 560_000);
  const report = '/api' + address + '/report';
  const trials = await answer(
    await page.request.get('/api' + address + '/trials'),
    z.array(withId),
  );
  const chosenTrialIds = trials.slice(0, 2).map(({ id }) => id);
  for (const recommendation of ['Keep the second model', 'Repeat the experiment']) {
    const data = {
      recommendation,
      chosenTrialIds,
      conclusion: 'It recalled the orders.',
      notes: '',
    };
    expect((await page.request.put(report, { data })).ok()).toBe(true);
    expect((await page.request.post(report + '/publish?awaiting-diagnosis=left-out')).ok()).toBe(
      true,
    );
  }
  const project = address.slice(0, address.indexOf('/experiments/'));
  const deployment = await page.request.post('/api' + project + '/deployments', {
    data: {
      name: 'Report choice',
      channel: 'api',
      enabled: true,
      ...comparedPair,
      confirmed: true,
    },
  });
  expect(deployment.ok()).toBe(true);
  const url = new URL(address + '/report?version=1&awaiting-diagnosis=left-out', page.url());
  await signIn(page, 'decision maker');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  for (const title of [
    'Pass rate by run',
    'Pass rate by config',
    'Latest verdicts',
    'Deployment usage',
    'Pending actions',
  ])
    await expect(region(page, title)).toBeVisible();
  const observations = region(page, 'Observed outcomes');
  await expect(observations.getByLabel('Experiment', { exact: true })).toContainText(name);
  await expect(observations.getByRole('row', { name: /Accuracy/ })).toContainText('+100 points');
  await expect(observations.getByRole('row', { name: /Token use/ })).toContainText('per trial');
  await expect(observations.getByRole('row', { name: /Latency/ })).toContainText('Median');
  await expect(observations.getByRole('row', { name: /Reliability/ })).toContainText('10 of 10');
  await expect(observations.getByRole('row', { name: /Reliability/ })).toContainText(
    'Observed tie',
  );
  await expect(observations.getByRole('link', { name: 'Compare runs' })).toHaveAttribute(
    'href',
    /scoring=original/,
  );
  await expect(region(page, 'Pass rate by run')).toContainText(name);
  await expect(region(page, 'Pass rate by config')).toContainText(
    new RegExp('House model v1 / House harness v1\\s*' + build + ' × \\S+ × memory on'),
  );
  await expect(region(page, 'Latest verdicts')).toContainText(/[+−]?\d+ to [+−]?\d+/);
  await expect(region(page, 'Decision required')).toContainText('Repeat the experiment');
  await page.getByRole('link', { name: 'Review report' }).click();
  await expect(page.getByText('Published · version 2')).toBeVisible();
  await expect(page.getByRole('link', { name: 'API · Report choice' })).toHaveAttribute(
    'href',
    /api-deployments\?deployment=/,
  );
  const decide = page.getByRole('button', { name: 'Record decision' });
  await page.getByRole('button', { name: /^Keep/ }).click();
  await expect(decide).toBeDisabled();
  await page.getByLabel('Reason', { exact: true }).fill('Consistent recall');
  await decide.click();
  await expect(page.getByRole('link', { name: /in Playground/ }).first()).toHaveAttribute(
    'href',
    /playground\?modelConfigVersionId=[\da-f-]+&harnessConfigVersionId=/,
  );
  await page.emulateMedia({ media: 'print' });
  await expect(
    page
      .locator('a')
      .filter({ hasText: /in Playground/ })
      .first(),
  ).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await page.getByRole('link', { name: /Second model v1 .*in Playground/ }).click();
  await expect(page.getByRole('heading', { name: 'Playground' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Model config version' })).toHaveValue(
    comparedPair.modelConfigVersionId,
  );
  await expect(page.getByRole('combobox', { name: 'Harness config version' })).toHaveValue(
    comparedPair.harnessConfigVersionId,
  );
  await expect(page.getByRole('region', { name: 'Active config' })).toContainText(
    'Second model v1',
  );
  await page.goBack();
  await page.getByRole('button', { name: 'Change decision' }).click();
  await page.getByRole('button', { name: /^Request more evidence/ }).click();
  await page.getByLabel('Reason', { exact: true }).fill('Check other agents');
  await decide.click();
  await expect(page.getByText('Earlier decisions')).toBeVisible();
  await page.reload();
  await expect(region(page, 'Decision')).toContainText(
    /Check other agents.*Earlier decisions.*Consistent recall/s,
  );
  await expect(page.getByRole('link', { name: /in Playground/ }).first()).toBeVisible();
  await page.goto(url.pathname + url.search);
  await expect(region(page, 'Hypothesis and setup')).toContainText(
    new RegExp(build + ' × \\S+ × memory on'),
  );
  await expect(page.getByRole('region', { name: 'Results', exact: true })).toContainText(
    /Chance if there were no effect\s*1 in \d+.*p-value 0\.\d+/is,
  );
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
