import { setupLog } from './compose.js';
import { expect, test, type Page } from '@playwright/test';

// The admin journey exercises the one-time link in the browser. Other selections
// consume it through HTTP once per worker, without changing the page's cookies.
let prepared: Promise<void> | undefined;
export async function setPassword(log: string, password: string): Promise<void> {
  const token = /\/start\/([\w-]+)/.exec(log)?.[1];
  if (!token) throw Error('Missing first admin link');
  const response = await fetch((process.env['PLATFORM_URL'] ?? '') + '/api/password-link/use', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, password }),
  });
  if (!response.ok && response.status !== 410)
    throw Error('Password setup failed (' + String(response.status) + ')');
}

/** Page requests and navigation share the same cookie jar. */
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
  await test.step('Sign in through the API', async () => {
    prepared ??= setPassword(setupLog(), process.env['ADMIN_PASSWORD'] ?? '');
    await prepared;
    const response = await page.request.post('/api/session', { data: { email, password } });
    if (!response.ok())
      throw Error('Sign in failed for ' + who + ' (' + String(response.status()) + ')');
    // Each network that Docker adds makes Chromium on Linux drop its requests, also for the app itself.
    await expect(async () => {
      await page.goto('/');
      await expect(page.getByText('Goblet of Fire has not started.')).toHaveCount(0, {
        timeout: 5_000,
      });
    }).toPass({ timeout: 60_000 });
  });
}
