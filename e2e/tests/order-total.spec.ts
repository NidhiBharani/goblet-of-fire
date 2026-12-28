import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';
import { valueOf } from '../trial-page.js';
test('an Engineer reads the saved settings of Order total', async ({ page }) => {
  await signIn(page, 'engineer');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Task Sets' })
    .click();
  await page.getByRole('link', { name: 'Order total', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Order total', level: 1 })).toBeVisible();
  await expect(page.getByText('Reply with the total of its amount column.')).toBeVisible();
  const check = page.getByRole('row').filter({ hasText: 'Total stated' });
  await expect(check).toContainText('Final answer matches');
  await expect(check).toContainText(String.raw`\b42\b`);
  await expect(valueOf(page, 'Network policy')).toHaveText('No internet');
});
