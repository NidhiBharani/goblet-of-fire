import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  adminEmail,
  hoursLater,
  newPassword,
  usePasswordLink,
  Visitor,
  type StartedApi,
  startApi,
} from './platform.js';

let api: StartedApi;
let password: string;
let visitor: Visitor;

beforeEach(async () => {
  api = await startApi();
  ({ admin: visitor, adminPassword: password } = api);
});

afterEach(async () => {
  vi.useRealTimers();
  await api.stop();
});

async function isSignedIn(who: Visitor): Promise<boolean> {
  return (await who.call('GET', '/api/session')).status === 200;
}

test('no script can read the session cookie, and no other site can send it', () => {
  expect(visitor.setCookie).toContain('HttpOnly');
  expect(visitor.setCookie).toContain('SameSite=Strict');
  // 7 days in seconds.
  expect(visitor.setCookie).toContain('Max-Age=604800');
  expect(visitor.setCookie).not.toContain('Secure');
});

test('the cookie travels only over HTTPS when the platform is served over HTTPS', async () => {
  const secure = await api.platform.startApi({ env: { PUBLIC_URL: 'https://evals.shop.example' } });
  const elsewhere = new Visitor(secure.origin);

  await elsewhere.signIn(adminEmail, password);

  expect(elsewhere.setCookie).toContain('Secure');
  await secure.app.close();
});

test('signing out ends that session and no other', async () => {
  const elsewhere = new Visitor(api.origin);
  await elsewhere.signIn(adminEmail, password);
  const { cookie } = visitor;

  await visitor.ok(204, 'DELETE', '/api/session');
  expect(visitor.cookie).toBe('goblet_session=');

  visitor.cookie = cookie;
  expect(await isSignedIn(visitor)).toBe(false);
  expect(await isSignedIn(elsewhere)).toBe(true);
});

test('a session survives an API restart and lasts 7 days', async () => {
  const restarted = await api.platform.startApi();
  const later = new Visitor(restarted.origin);
  later.cookie = visitor.cookie;

  hoursLater(7 * 24 - 0.1);
  expect(await isSignedIn(later)).toBe(true);
  hoursLater(0.2);
  expect(await isSignedIn(later)).toBe(false);
  await restarted.app.close();
});

test('changing the password ends every session at once', async () => {
  const changed = newPassword();
  const link = await api.platform.setUp({ newLink: true });
  expect(await isSignedIn(visitor)).toBe(true);

  const elsewhere = new Visitor(api.origin);
  await usePasswordLink(elsewhere, link, changed);

  expect(await isSignedIn(visitor)).toBe(false);
  expect(await isSignedIn(elsewhere)).toBe(true);
  expect((await visitor.signIn(adminEmail, password)).status).toBe(401);
  expect((await visitor.signIn(adminEmail, changed)).status).toBe(204);
});
