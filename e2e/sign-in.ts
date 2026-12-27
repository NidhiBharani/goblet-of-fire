import type { Page } from '@playwright/test';

/** Signs in on the sign-in page as the first admin or one of the accounts made for tests. */
export async function signIn(
  page: Page,
  who:
    'author' | 'reviewer' | 'decision maker' | 'admin' | 'engineer' | 'second engineer' | 'no role',
): Promise<void> {
  const accounts = {
    author: ['author@test.example', process.env['TEST_ACCOUNTS_PASSWORD']],
    reviewer: ['reviewer@test.example', process.env['TEST_ACCOUNTS_PASSWORD']],
    'decision maker': ['decision-maker@test.example', process.env['TEST_ACCOUNTS_PASSWORD']],
    admin: [process.env['ADMIN_EMAIL'], process.env['ADMIN_PASSWORD']],
    engineer: ['engineer@test.example', process.env['TEST_ACCOUNTS_PASSWORD']],
    'second engineer': ['second-engineer@test.example', process.env['TEST_ACCOUNTS_PASSWORD']],
    'no role': ['no-role@test.example', process.env['TEST_ACCOUNTS_PASSWORD']],
  };
  const [email = '', password = ''] = accounts[who];
  await page.goto('/');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}
