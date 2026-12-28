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
      if (kind === 'model') await field('Model entry').selectOption({ label: 'deepseek-v4-pro' });
      else await field('Harness build').selectOption({ label: 'Hermes Agent 1.1.1' });
      await field('Change note').fill('House defaults');
      await main.getByRole('button', { name: 'Save version' }).click();
      await expect(main.getByRole('heading', { name, level: 1 })).toBeVisible();
      if (kind === 'model') {
        await expect(valueOf(page, 'Model')).toHaveText('deepseek-v4-pro');
        for (const setting of ['Temperature', 'Thinking effort', 'Max output tokens'])
          await expect(valueOf(page, setting)).toHaveText('Model default');
      } else {
        await expect(valueOf(page, 'Harness')).toHaveText('Hermes Agent');
        await expect(valueOf(page, 'Harness version')).toHaveText('1.1.1');
        await expect(valueOf(page, 'Step budget')).toHaveText('30');
        await expect(valueOf(page, 'Token budget')).toHaveText('200,000');
      }
      await expect(main.getByRole('textbox')).toHaveCount(0);
      await expect(main.getByRole('link', { name: 'New version' })).toBeVisible();
      await other.goto(path);
      await other.getByRole('link', { name, exact: true }).click();
      await expect(valueOf(other, 'Change note')).toHaveText('House defaults');
      await expect(other.getByRole('link', { name: 'New version' })).toHaveCount(0);
      for (const locked of [path + '/new', page.url() + '/edit']) {
        await other.goto(locked);
        await expect(other.getByRole('heading', { name: 'Permission required' })).toBeVisible();
      }
    }
  } finally {
    await other.close();
  }
});
