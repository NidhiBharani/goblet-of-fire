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
