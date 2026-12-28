import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';

test('an Author opens a task and carries its question into the editor', async ({ page }) => {
  await signIn(page, 'author');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Task Sets', exact: true })
    .click();
  await page.getByRole('link', { name: 'Order total', exact: true }).click();
  await page.getByRole('link', { name: 'Edit task' }).click();
  await expect(page.getByLabel('Step prompt', { exact: true })).toHaveValue(
    /total of its amount column/,
  );
});
