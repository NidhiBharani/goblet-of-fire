import { expect, test } from '@playwright/test';
import { signIn } from '../sign-in.js';
import { valueOf } from '../trial-page.js';

test('an Engineer reads both saved settings and a Decision maker can inspect but cannot edit either', async ({
  page,
  browser,
}) => {
  await signIn(page, 'engineer');
  await expect(page).toHaveURL(/\/projects\/[^/]+\//);
  const root = new URL(page.url()).pathname.split('/').slice(0, 3).join('/');
  const main = page.getByRole('main');
  const field = (name: string) => main.getByLabel(name, { exact: true });
  const other = await browser.newPage({ baseURL: process.env['PLATFORM_URL'] ?? '' });
  try {
    await signIn(other, 'decision maker');
    for (const kind of ['model', 'harness']) {
      const path = root + '/' + kind + '-configs';
      const name = 'House ' + kind + ' settings';
      await page.goto(path + '/new');
      await field(kind === 'model' ? 'Model config name' : 'Harness config name').fill(name);
      if (kind === 'model') await field('Model entry').selectOption({ label: 'gpt-6-luna' });
      else await field('Harness build').selectOption({ label: 'Hermes Agent 1.1.1' });
      await field('Change note').fill('House defaults');
      await main.getByRole('button', { name: 'Save version' }).click();
      await expect(main.getByRole('heading', { name, level: 1 })).toBeVisible();
      if (kind === 'model') {
        await expect(field('Max output tokens')).toHaveValue('65536');
        await expect(field('Temperature')).toHaveValue('');
        await expect(field('Thinking effort').locator('option:checked')).toHaveText(
          'Model default',
        );
      } else {
        await expect(field('Harness build').locator('option:checked')).toHaveText(
          'Hermes Agent 1.1.1',
        );
        await expect(field('Step budget')).toHaveValue('30');
        await expect(field('Token budget')).toHaveValue('200000');
      }
      await expect(field('Change note')).toBeEditable();
      await expect(main.getByRole('heading', { name: 'Version history' })).toBeVisible();
      await other.goto(path);
      await other.getByRole('link', { name, exact: true }).click();
      await expect(valueOf(other, 'Change note')).toHaveText('House defaults');
      await expect(other.getByRole('button', { name: 'Save version' })).toHaveCount(0);
      for (const locked of [path + '/new', page.url() + '/edit']) {
        await other.goto(locked);
        await expect(other.getByRole('heading', { name: 'Permission required' })).toBeVisible();
      }
    }
  } finally {
    await other.close();
  }
});
