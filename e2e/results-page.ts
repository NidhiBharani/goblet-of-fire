import { expect, type Page } from '@playwright/test';
import { signIn } from './sign-in.js';
export const region = (page: Page, name: string) => page.getByRole('region', { name });
export const filter = (page: Page) => page.getByRole('group', { name: 'Awaiting diagnosis' });

export async function openExperiments(page: Page): Promise<void> {
  await signIn(page, 'engineer');
  await page.getByRole('navigation', { name: 'Main' }).getByText('Experiments').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Experiments' })).toBeVisible();
}

export async function waitForVerdict(page: Page, timeout = 280_000): Promise<void> {
  await expect(page).toHaveURL(/\/results(?:\?|$)/);
  await expect(async () => {
    await page.reload();
    await expect(region(page, 'Verdict')).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout });
}
