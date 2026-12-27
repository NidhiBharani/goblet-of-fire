import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';
import { valueOf } from '../trial-page.js';
test('an Engineer reads the saved settings of House config', async ({ page }) => {
  await signIn(page, 'engineer');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Configs' })
    .click();
  await page.getByRole('link', { name: 'House config', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'House config', level: 1 })).toBeVisible();
  await expect(valueOf(page, 'Harness')).not.toBeEmpty();
  await expect(valueOf(page, 'Harness version')).toHaveText(/\d/);
  await expect(valueOf(page, 'Model')).toHaveText('deepseek-v4-pro');
  await expect(valueOf(page, 'Temperature')).toHaveText('Model default');
  await expect(valueOf(page, 'Thinking effort')).toHaveText('Model default');
  await expect(valueOf(page, 'Max output tokens')).toHaveText('Model default');
  await expect(valueOf(page, 'Step budget')).toHaveText('30');
  await expect(valueOf(page, 'Token budget')).toHaveText('200,000');
  // Nothing on the screen can change it.
  await expect(page.getByRole('main').getByRole('textbox')).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('button')).toHaveCount(0);
});
