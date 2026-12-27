import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';
import { valueOf } from '../trial-page.js';

test('the task list shows agents and tags and narrows to one agent, and a task shows its own', async ({
  page,
}) => {
  await signIn(page, 'engineer');
  await page.getByRole('link', { name: 'Tasks' }).click();
  const filter = page.getByRole('group', { name: 'Agent' });
  const button = (name: RegExp) => filter.getByRole('button', { name });
  const tasks = page.getByRole('main').getByRole('rowheader');

  // The tasks made for tests have an agent of their own.
  await expect(button(/^All/)).toHaveAttribute('aria-pressed', 'true');
  await expect(tasks.filter({ hasText: 'Wrong answer' })).toBeVisible();
  const seeded = page.getByRole('row').filter({ hasText: 'Order total' });
  await expect(seeded.getByRole('cell')).toHaveText([
    /.+/,
    'File analyst',
    'File analysis',
    'Control',
    '1',
    '1',
    'Final answer matches',
    'No review',
    /Ready/,
    'No internet',
  ]);

  await expect(page.getByRole('button', { name: /Publish version/ })).toHaveCount(0);
  await button(/^File analyst/).press('Space');

  await expect(tasks).toHaveText(['Order total']);
  await expect(page.getByText(/^1 of \d+ tasks$/)).toBeVisible();
  // The address holds the choice, so a link and the way back keep it.
  await page.reload();
  await expect(button(/^File analyst/)).toHaveAttribute('aria-pressed', 'true');
  await expect(tasks).toHaveText(['Order total']);

  await page.getByRole('link', { name: 'Order total' }).click();
  await expect(page.getByText(/Answers are hidden/)).toBeVisible();
  await expect(page.locator('.expected').first()).toBeVisible();
  await expect(valueOf(page, 'Agent')).toHaveText('File analyst');
  await expect(valueOf(page, 'Focus')).toHaveText('File analysis');
  await expect(valueOf(page, 'Measures')).toHaveText('Control');
  await page.goBack();
  await expect(tasks).toHaveText(['Order total']);

  await button(/^All/).click();
  await expect(tasks.filter({ hasText: 'Wrong answer' })).toBeVisible();
});

test('an author writes, validates and publishes a task and starts a new version from its history', async ({
  page,
  browser,
}) => {
  const admin = await browser.newPage();
  await signIn(admin, 'admin');
  await expect(admin.getByRole('navigation', { name: 'Main' })).toBeVisible();
  const project: unknown = await (
    await admin.request.post('/api/projects', { data: { name: 'Writing tasks' } })
  ).json();
  if (
    !project ||
    typeof project !== 'object' ||
    !('id' in project) ||
    typeof project.id !== 'string'
  )
    throw new Error('Missing project');
  const projectId = project.id;
  const base = '/projects/' + projectId;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  try {
    for (const role of ['author', 'engineer']) {
      expect(
        (
          await admin.request.post('/api/invitations', {
            data: { projectId, role, email: role + '@test.example' },
          })
        ).ok(),
      ).toBe(true);
    }
    await signIn(page, 'author');
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await page.goto(base + '/tasks');
    await button('New task').click();
    await field('Task key').fill('TOTAL-1');
    await field('Name').fill('Calculate total');
    await field('Agent').selectOption({ label: 'File analyst' });
    await field('Focus').fill('Totals');
    await field('Measures').selectOption('control');
    await button('Create draft').click();
    await field('Session 1').fill('Add 40 and 2.');
    await button('Add session').click();
    await field('Session 2').fill('Return just the total.');
    await button('Add file').first().click();
    await field('Starting files path').fill('numbers.txt');
    await field('Starting files content').fill('40 2');
    await field('Steps').fill('8');
    await field('Minutes').fill('2');
    await field('Memory (GB)').fill('1');
    await field('Network policy').selectOption('limited');
    await field('Allowed domains, one per line').fill('example.org');
    await field('Final answer').fill('42');
    await field('No review').check();
    await button('Add check').click();
    await field('Check name').first().fill('Total');
    await field('Expected value').fill('42');
    await field('Required').check();
    await field('Weight').fill('3');
    await field('Check type').selectOption('file_exists');
    await button('Add check').click();
    await field('Check name').last().fill('Total');
    await field('File path').fill('numbers.txt');
    await field('Check type').selectOption('unit_tests');
    await button('Add check').click();
    await field('Check name').last().fill('Inputs');
    await button('Add file').last().click();
    await field('Hidden tests path').fill('test_numbers.py');
    await field('Hidden tests content').fill(
      'def test_inputs():\n    assert open("numbers.txt").read() == "40 2"',
    );
    await button('Weighted score').click();
    await field('Task pass mark (%)').fill('90');
    await field('Reason for version').fill('Check arithmetic');
    await button('Save version').click();
    await expect(page.getByRole('alert')).toContainText('checks.name');
    await field('Check name').nth(1).fill('File');
    await button('Save version').click();
    await button('Run validation').click();
    const validation = page.getByRole('region', { name: /Validation/ });
    await expect(validation).toContainText('untouched workspace', { timeout: 90000 });
    await validation.locator('summary').first().click();
    await expect(validation).toContainText('Expected 42');
    await button('Run again').click();
    await button('Mark as ready').click({ timeout: 90000 });
    await expect(page.getByText(/Check arithmetic · not reviewed/)).toBeVisible();
    await page.goto(base + '/tasks');
    await button('View changes').click();
    await expect(page.getByText('Added · Calculate total v1')).toBeVisible();
    await field('Publication reason').fill('First release');
    await button('Publish version 1').click();
    await expect(page.getByText(/Set version 1 is in use/)).toBeVisible();
    await page.getByRole('link', { name: 'Calculate total' }).click();
    await page.getByRole('link', { name: 'Edit task' }).click();
    await field('Expected value').fill('Forty-two');
    await field('Reason for version').fill('Accept words');
    await button('Save version').click();
    await page.getByRole('link', { name: 'Versions' }).click();
    const checks = page.getByRole('row', { name: /^Checks/ });
    await expect(checks).toContainText('42');
    await expect(checks).toContainText('Forty-two');
    await expect(page.getByText('Unchanged').first()).toBeVisible();
    await expect(page.getByRole('row', { name: /Effect on results/ })).toContainText(/rescore/i);
    await button('Request rescoring').click();
    await expect(page.getByRole('dialog').getByRole('option').last()).toContainText(
      'engineer@test.example',
    );
    await button('Close').click();
    await button('Draft from version 1').click();
    await expect(field('Expected value')).toHaveValue('42');
    await field('Reason for version').fill('Restore digits');
    await button('Save version').click();
    await expect(page.getByText(/A newer version was saved/)).toBeVisible();
    await expect(page.getByRole('table').first()).toContainText('Forty-two');
    await button('Save over newer version').click();
    await expect(page.getByText(/Version 3.*Restore digits/)).toBeVisible();
    await page.goto(base + '/tasks');
    await page.getByText('Import tasks', { exact: true }).click();
    await field('Choose ZIP').setInputFiles({
      name: 'broken.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from('broken'),
    });
    await expect(page.getByRole('alert')).toContainText('nothing was saved');
    await expect(page.getByRole('alert')).toContainText('upload · path');
    await button('Import shipped folder').click();
    await expect(page.getByText(/drafts imported|nothing was saved/)).toBeVisible();
  } finally {
    await admin.request.post('/api' + base + '/archive');
    await admin.close();
  }
});
