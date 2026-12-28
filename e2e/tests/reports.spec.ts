import { primaryBuild } from '../adapter-fixtures.js';
import { startExperiment } from '../start-experiment.js';
import { expect, test } from '@playwright/test';
import { mailText } from '../mail.js';
import { signIn } from '../sign-in.js';
import { openExperiments, region, waitForVerdict } from '../results-page.js';
test('an Engineer publishes two versions and shares the first with a Decision maker', async ({
  page,
}) => {
  test.setTimeout(720_000);
  await openExperiments(page);
  const { address } = await startExperiment(page, 'Shared evidence', {
    main: ['Recall 01, second model only', 'Recall 02, second model only'],
    trialsPerTask: { main: 1, other: 1 },
  });
  await page.goto(address + '/results');
  await waitForVerdict(page, 560_000);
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
  await expect(page).toHaveURL(/awaiting-diagnosis=left-out/);
  const setup = region(page, 'Hypothesis and setup');
  await setup.getByText('Task and profile versions').click();
  await expect(setup.getByRole('link', { name: /Recall 01.*v1/ })).toHaveAttribute(
    'href',
    /tasks\/[\da-f-]+$/,
  );
  await expect(setup.getByRole('table')).toContainText('No profile');
  await expect(setup.getByRole('link', { name: 'House config v1' })).toHaveAttribute(
    'href',
    /configs\/[\da-f-]+$/,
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
  const { address, comparedId } = await startExperiment(page, name, {
    main: Array.from(
      { length: 10 },
      (_, i) => 'Recall ' + String(i + 1).padStart(2, '0') + ', second model only',
    ),
    trialsPerTask: { main: 1, other: 1 },
  });
  await page.goto(address + '/results');
  await waitForVerdict(page, 560_000);
  const report = '/api' + address + '/report';
  const response: unknown = await (await page.request.get('/api' + address + '/trials')).json();
  if (!Array.isArray(response)) throw Error('Expected report trials');
  const chosenTrialIds = response.slice(0, 2).map((trial: unknown) => {
    if (!trial || typeof trial !== 'object' || !('id' in trial) || typeof trial.id !== 'string')
      throw Error('Missing trial id');
    return trial.id;
  });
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
      configVersionId: comparedId,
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
  await expect(region(page, 'Pass rate by run')).toContainText(name);
  await expect(region(page, 'Pass rate by config')).toContainText(
    new RegExp('House config\\s*' + build + ' × \\S+ × memory on'),
  );
  await expect(region(page, 'Latest verdicts')).toContainText(/[+−]?\d+ to [+−]?\d+/);
  await expect(region(page, 'Decision required')).toContainText('Repeat the experiment');
  await page.getByRole('link', { name: 'Review report' }).click();
  await expect(page.getByText('Published · version 2')).toBeVisible();
  await expect(page.getByRole('link', { name: 'API · Report choice' })).toHaveAttribute(
    'href',
    /deployments\?deployment=/,
  );
  const decide = page.getByRole('button', { name: 'Record decision' });
  await page.getByRole('button', { name: /^Keep/ }).click();
  await expect(decide).toBeDisabled();
  await page.getByLabel('Reason', { exact: true }).fill('Consistent recall');
  await decide.click();
  await expect(page.getByRole('link', { name: /in Playground/ }).first()).toHaveAttribute(
    'href',
    /playground\?version=/,
  );
  await page.emulateMedia({ media: 'print' });
  await expect(
    page
      .locator('a')
      .filter({ hasText: /in Playground/ })
      .first(),
  ).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await page.getByRole('link', { name: /Second model v1 in Playground/ }).click();
  await expect(page.getByRole('heading', { name: 'Playground' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Saved config' })).toHaveValue(comparedId);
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
