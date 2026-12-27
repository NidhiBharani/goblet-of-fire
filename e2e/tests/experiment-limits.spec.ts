import { expect, test, type Page } from '@playwright/test';
import { signIn } from '../sign-in.js';

const settingsLink = (page: Page) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Project settings' });
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });

test('the admin lowers a limit and reads it back, and an engineer cannot open the page', async ({
  page,
}) => {
  await signIn(page, 'admin');
  await settingsLink(page).click();
  await expect(heading(page, 'Project settings')).toBeVisible();

  const card = page.getByRole('region', { name: 'Experiment limits' });
  const trials = card.getByLabel('Concurrent trials');
  const addresses = card.getByLabel('Outside addresses');
  await expect(card.getByLabel('Minutes per trial')).toHaveValue('30');
  await expect(trials).toHaveValue('8');
  await expect(trials).toHaveAccessibleDescription('Set by the platform');
  await expect(card).toContainText('must fit the machine');
  await expect(card).toContainText('32 processors, 64 GB of memory and 160 GB of disk');

  await trials.fill('6');
  await expect(card).toContainText('24 processors, 48 GB of memory and 120 GB of disk');
  await addresses.fill('localhost');
  await card.getByRole('button', { name: 'Save limits' }).click();
  await expect(card.getByRole('alert')).toContainText('"localhost" is a private or local address.');
  await addresses.fill('shop.example\napi.shop.example');
  await card.getByRole('button', { name: 'Save limits' }).click();
  await expect(card.getByRole('status')).toHaveText('Saved as version 2');
  await expect(card.getByRole('alert')).toBeHidden();

  await page.reload();
  await expect(trials).toHaveValue('6');
  await expect(trials).toHaveAccessibleDescription(/^Set by Mara, /);
  await expect(card.getByLabel('Minutes per trial')).toHaveAccessibleDescription(
    'Set by the platform',
  );
  await expect(addresses).toHaveValue('api.shop.example\nshop.example');
  const address = new URL(page.url()).pathname;

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(heading(page, 'Sign in')).toBeVisible();
  await signIn(page, 'engineer');
  await expect(heading(page, 'Dashboard')).toBeVisible();
  await expect(settingsLink(page)).toBeVisible();
  await page.goto(address);
  await expect(heading(page, 'Archive and cleanup')).toBeVisible();
  await expect(card).toHaveCount(0);
});
