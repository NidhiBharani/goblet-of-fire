import { expect, test } from '@playwright/test';
import { manifests, setupLog } from '../compose.js';
import { readPassedOrderTotal, valueOf } from '../trial-page.js';

/** A real trial. */
test.setTimeout(120_000);

test('the admin sets a password from the setup log, signs in, and runs and reads a trial', async ({
  page,
}) => {
  const email = process.env['ADMIN_EMAIL'] ?? '';
  const password = process.env['ADMIN_PASSWORD'] ?? '';
  const heading = (name: string) => page.getByRole('heading', { level: 1, name });
  const start = /http:\/\/localhost:\d+(\/start\/\S+)/.exec(setupLog())?.[1] ?? '';

  await page.goto('/setup');
  await expect(heading('Sign in')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();

  await page.goto(start);
  await expect(heading('Set the admin password')).toBeVisible();
  await expect(page.getByLabel('Email')).toHaveValue(email);
  await page.getByLabel('New password').fill('too short');
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await expect(page.getByRole('alert')).toContainText('Use at least 12 characters.');
  await page.getByLabel('New password').fill(password);
  await page.getByRole('button', { name: 'Save and continue' }).click();

  await expect(heading('Setup')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Account' })).toContainText('Mara');
  await expect(page.getByRole('group', { name: 'Account' })).toContainText('Admin');

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(heading('Sign in')).toBeVisible();
  await page.goto('/setup?from=bookmark');
  await expect(heading('Sign in')).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('not the password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('Incorrect email or password.');
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(heading('Setup')).toBeVisible();
  await expect(page).toHaveURL(/\/setup\?from=bookmark$/);

  await page.goto(start);
  await expect(page.getByRole('alert')).toContainText('expired or was already used');

  await page.goto('/');
  await page.getByRole('link', { name: 'Configs' }).click();
  await page.getByRole('link', { name: 'House config' }).click();
  await expect(valueOf(page, 'Harness')).toHaveText(
    manifests().find((manifest) => manifest.default)?.name ?? '',
    { ignoreCase: true },
  );
  await page.getByRole('link', { name: 'Tasks' }).click();
  await page.getByRole('link', { name: 'Order total' }).click();
  await page.getByRole('button', { name: 'Start trial' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Trial \d+$/ })).toBeVisible();
  // Nothing loads the page again.
  await expect(page.getByRole('status')).toHaveText('Graded', { timeout: 60_000 });
  await readPassedOrderTotal(page);
});
