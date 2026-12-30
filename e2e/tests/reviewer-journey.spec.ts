import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';

test('a Reviewer checks assignments and opens a task to read its prompt', async ({ page }) => {
  await signIn(page, 'reviewer');
  const navigation = page.getByRole('navigation', { name: 'Main' });
  await navigation.getByRole('link', { name: 'Reviews', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Reviews', level: 1 })).toBeVisible();
  await navigation.getByRole('link', { name: 'Task Sets', exact: true }).click();
  await page.getByRole('link', { name: 'Order total', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Task steps' })).toContainText('orders.csv');
});
