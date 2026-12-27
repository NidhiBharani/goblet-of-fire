import { expect, test } from '@playwright/test';
import { compose } from '../compose.js';
import { signIn } from '../sign-in.js';

/** Real trials, one at a time. */
test.setTimeout(240_000);

test('an engineer pauses a run, resumes it and cancels it, and nobody else is offered to', async ({
  page,
  browser,
}) => {
  const main = page.getByRole('main');
  const region = (name: string) => page.getByRole('region', { name, exact: true });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const badge = (state: string) => main.getByText(state, { exact: true }).first();
  const count = async (name: string) => {
    const one = region('Trials').locator('dl > div').filter({ hasText: name });
    return Number(await one.getByRole('definition').textContent());
  };

  const waitUntil = async (check: () => Promise<void>) => {
    await expect(async () => {
      await expect(region('Trials')).toBeVisible({ timeout: 2_000 });
      await check();
    }).toPass({ timeout: 90_000, intervals: [500] });
  };

  await signIn(page, 'engineer');
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await page.getByRole('button', { name: 'New experiment' }).click();
  await page.getByLabel('Name').fill('Controlled run');
  await page.getByRole('button', { name: 'Create draft' }).click();
  const configs = region('Configs');
  await configs.getByLabel('Baseline').selectOption('Script tools, version 1');
  await configs.getByRole('button', { name: 'Add config' }).click();
  await configs.getByLabel('Config version').selectOption('Script comparison, version 1');
  await configs.getByLabel('Label').fill('Second model');
  await page.getByLabel('Expected outcome').fill('Both wait.');
  await region('Agents').getByLabel('Platform tester').check();
  const tasks = region('Tasks');
  await tasks.getByRole('checkbox', { name: 'Use all shown', exact: true }).uncheck();
  const task = 'Short wait';
  await tasks.getByRole('checkbox', { name: `Use ${task}`, exact: true }).check();
  await tasks.getByRole('checkbox', { name: `Main ${task}`, exact: true }).check();
  await tasks.getByLabel('Trials per main task').fill('2');
  await page.getByLabel('Spending cap in tokens').fill('1000000');
  await button('Save draft').click();
  await expect(page.getByRole('status')).toHaveText('Saved');

  // 2 configs x 1 task x 2 trials of about 20 seconds. None starts before one at a time is set.
  compose('pause', 'orchestrator');
  try {
    await button('Lock plan and run').click();
    await expect(page).toHaveURL(/\/run$/);
    const concurrent = page.getByRole('form', { name: 'Concurrent trials' });
    await expect(concurrent.getByLabel('Concurrent trials')).toHaveValue('4');
    await expect(concurrent).toContainText(/Maximum \d/);
    await concurrent.getByLabel('Concurrent trials').fill('1');
    await concurrent.getByRole('button', { name: 'Update' }).click();
    await expect(region('Event log').getByRole('row').nth(1)).toContainText('From 4 to 1');
    const admin = await browser.newPage();
    try {
      await signIn(admin, 'admin');
      await admin.getByRole('link', { name: 'Project settings' }).click();
      const amount = admin.getByLabel('Monthly budget in dollars');
      await amount.fill('0');
      await admin.getByRole('button', { name: 'Save budget' }).click();
      try {
        await expect(main).toContainText('project budget reached');
        await expect(main).toContainText('raise the monthly budget in Project settings');
        await expect(button('Resume')).toHaveCount(0);
      } finally {
        await amount.clear();
        await admin.getByRole('button', { name: 'Save budget' }).click();
        await expect(admin.getByRole('region', { name: 'Budget', exact: true })).toContainText(
          'No budget set',
        );
      }
      await expect(badge('Running')).toBeVisible();
    } finally {
      await admin.close();
    }
  } finally {
    compose('unpause', 'orchestrator');
  }

  await waitUntil(async () => {
    expect(await count('Running')).toBe(1);
  });
  await expect(region('Progress')).toContainText('Second model');
  await expect(main).toContainText('Pass rates are hidden until all trials finish.');
  await expect(main).not.toContainText(/passed|failed trials/i);
  await button('Pause').click();
  await expect(badge('Paused')).toBeVisible();
  await expect(main.getByText(/Paused by Engineer, /)).toBeVisible();
  await expect(button('Pause')).toBeHidden();
  await waitUntil(async () => {
    expect(await count('Running')).toBe(0);
  });
  expect(await count('Finished')).toBe(1);
  expect(await count('Queued')).toBe(3);
  await expect(region('Progress')).toContainText('1 of 2');
  await expect(region('Budget')).toContainText('tokens');
  const address = page.url();

  await button('Sign out').click();
  await signIn(page, 'second engineer');
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  await page.goto(address);
  await expect(badge('Paused')).toBeVisible();
  await expect(region('Event log')).toContainText('Paused');
  for (const name of ['Pause', 'Resume', 'Cancel run', 'Update']) {
    await expect(button(name)).toBeHidden();
  }
  await button('Sign out').click();
  await signIn(page, 'engineer');
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  await page.goto(address);
  // Nothing went on meanwhile.
  await expect(badge('Paused')).toBeVisible();
  expect(await count('Finished')).toBe(1);

  await button('Resume').click();
  await expect(badge('Running')).toBeVisible();
  await waitUntil(async () => {
    expect(await count('Running')).toBe(1);
  });

  // Cancelling is for good, so it is asked twice.
  await button('Cancel run').click();
  const dialog = page.getByRole('dialog', { name: 'Cancel run' });
  await dialog.getByRole('button', { name: 'Go back' }).click();
  await expect(badge('Running')).toBeVisible();
  await button('Cancel run').click();
  await dialog.getByRole('button', { name: 'Cancel for good' }).click();
  await expect(badge('Cancelled')).toBeVisible();
  await expect(main.getByText(/There is no verdict/)).toBeVisible();
  expect(await count('Finished')).toBe(1);
  expect(await count('Cancelled')).toBe(3);
  for (const name of ['Pause', 'Resume', 'Cancel run', 'Update']) {
    await expect(button(name)).toBeHidden();
  }
  await expect(region('Event log').getByRole('row')).toHaveText([
    /^Time/,
    /Cancelled/,
    /Resumed/,
    /Paused/,
    /Resumed/,
    /Paused/,
    /Concurrent trials changed/,
    /Started/,
  ]);

  // It never completes, so nothing here waits for that. Its one finished trial can be read.
  const tabs = page.getByRole('navigation', { name: 'Experiment' });
  await tabs.getByRole('link', { name: 'Failures', exact: true }).click();
  await expect(region('No failure counts')).toContainText('The run was cancelled');
  await region('No failure counts').getByRole('link', { name: 'Trials' }).click();
  await expect(region('Trials').getByRole('button', { name: /^All/ })).toContainText('4');
  await expect(region('Trials').getByRole('row').filter({ hasText: 'Cancelled' })).toHaveCount(3);
});
