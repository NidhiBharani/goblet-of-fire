import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { z } from 'zod';
import {
  adminEmail,
  hoursLater,
  newPassword,
  Platform,
  usePasswordLink,
  Visitor,
} from './platform.js';
import { readMail, tokenIn } from './inbox.js';
import { startInbox } from './services.js';

let inbox: Awaited<ReturnType<typeof startInbox>>;
let platform: Platform;
let api: Awaited<ReturnType<Platform['startApi']>>;
let admin: Visitor;
beforeAll(async () => {
  inbox = await startInbox();
  platform = await Platform.start({ INBOX_HOST: inbox.host, INBOX_SMTP_PORT: String(inbox.port) });
  api = await platform.startApi();
  admin = new Visitor(api.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
});
afterEach(() => {
  vi.useRealTimers();
});
afterAll(async () => {
  await api.app.close();
  await platform.stop();
  await inbox.stop();
});
const visitor = () => new Visitor(api.origin);
const signUp = (email: string, password: string) =>
  visitor().call('POST', '/api/sign-up', { name: 'Lena', email, password });
const confirm = (who: Visitor, token: string, password?: string) =>
  who.call('POST', '/api/email-confirmation/use', { token, password });
const confirmation = async (email: string, skip = 0) =>
  tokenIn(await readMail(inbox.url, email, 'Email confirmation', skip), 'confirm-email');

test('private sign-up, single-use confirmation, pending access and one request a day', async () => {
  const email = 'new@shop.example',
    password = newPassword();
  const who = visitor();
  const first = await signUp(email, password);
  expect(first.status).toBe(202);
  expect((await who.signIn(email, password)).status).toBe(401);
  const token = await confirmation(email);
  expect((await confirm(who, token, password)).status).toBe(204);
  expect((await confirm(visitor(), token)).status).toBe(410);
  expect(await signUp(email, newPassword())).toEqual(first);
  expect(await readMail(inbox.url, email, 'Email confirmation', 1)).toContain(
    'already has an account',
  );
  expect((await visitor().signIn(email, password)).status).toBe(204);
  expect((await who.call('GET', '/api/account')).body).toMatchObject({ state: 'pending', email });
  expect((await who.call('GET', '/api/session')).status).toBe(403);
  expect((await who.call('GET', '/api/access-contacts')).body).toEqual([{ name: 'Mara' }]);
  expect(await readMail(inbox.url, adminEmail, 'Access requested')).toContain(email);
  for (let i = 0; i < 2; i++)
    expect(
      (await who.call('POST', '/api/access-requests', { permission: 'task.edit' })).status,
    ).toBe(202);
  expect(await readMail(inbox.url, adminEmail, 'Access requested', 1)).toContain('task.edit');
  const emails = z
    .array(z.object({ kind: z.string() }))
    .parse((await admin.call('GET', '/api/emails')).body);
  expect(emails.filter((m) => m.kind === 'access_request')).toHaveLength(2);
});

test('opening an unsolicited confirmation cannot activate a stranger’s password', async () => {
  const email = 'claimed@shop.example',
    earlier = newPassword(),
    owners = newPassword();
  await signUp(email, earlier);
  const oldToken = await confirmation(email);
  expect((await confirm(visitor(), oldToken)).status).toBe(428);
  expect((await confirm(visitor(), oldToken, owners)).status).toBe(400);
  expect((await visitor().signIn(email, earlier)).status).toBe(401);
  expect((await signUp(email, owners)).status).toBe(202);
  expect((await confirm(visitor(), oldToken)).status).toBe(410);
  expect((await confirm(visitor(), await confirmation(email, 1), owners)).status).toBe(204);
  expect((await visitor().signIn(email, earlier)).status).toBe(401);
  expect((await visitor().signIn(email, owners)).status).toBe(204);
});

test('replacement confirmation ends the old one and expiry frees the address', async () => {
  const email = 'expires@shop.example';
  await signUp(email, newPassword());
  const first = await confirmation(email);
  await visitor().call('POST', '/api/email-confirmation/send', { email });
  expect((await confirm(visitor(), first)).status).toBe(410);
  const next = await confirmation(email, 1);
  hoursLater(24.1);
  expect((await confirm(visitor(), next)).status).toBe(410);
  expect((await admin.call('GET', '/api/accounts')).body).not.toContainEqual(
    expect.objectContaining({ email }),
  );
  expect((await signUp(email, newPassword())).status).toBe(202);
});

test('password changes and resets end other sessions, email changes only after confirmation', async () => {
  const email = 'account@shop.example',
    password = newPassword(),
    changed = newPassword(),
    who = visitor(),
    other = visitor();
  await signUp(email, password);
  await confirm(who, await confirmation(email), password);
  await other.signIn(email, password);
  const change = (currentPassword: string) =>
    who.call('POST', '/api/account/password', { currentPassword, newPassword: changed });
  expect((await change(changed)).status).toBe(400);
  expect((await change(password)).status).toBe(204);
  const profile = (v: Visitor) => v.call('GET', '/api/account');
  expect((await profile(other)).status).toBe(401);
  expect((await who.call('PATCH', '/api/account', { name: 'Kay' })).body).toMatchObject({
    name: 'Kay',
  });
  const next = 'next@shop.example';
  await who.call('POST', '/api/account/email', { email: next });
  expect((await profile(who)).body).toMatchObject({ email, pendingEmail: next });
  expect((await other.signIn(email, changed)).status).toBe(204);
  await confirm(visitor(), await confirmation(next));
  expect((await profile(who)).body).toMatchObject({ email: next, pendingEmail: null });
  expect((await visitor().signIn(email, changed)).status).toBe(401);
  const reset = (email: string) => visitor().call('POST', '/api/password-reset', { email });
  expect(await reset(next)).toEqual(await reset(email));
  const token = tokenIn(await readMail(inbox.url, next, 'Password reset'), 'reset-password');
  hoursLater(1.1);
  expect((await visitor().call('POST', '/api/password-link/read', { token })).status).toBe(410);
  await reset(next);
  const fresh = tokenIn(await readMail(inbox.url, next, 'Password reset', 1), 'reset-password');
  const use = () =>
    visitor().call('POST', '/api/password-link/use', { token: fresh, password: newPassword() });
  expect((await use()).status).toBe(204);
  expect((await use()).status).toBe(410);
  expect((await profile(other)).status).toBe(401);
  expect((await profile(who)).status).toBe(401);
});

test('limits and sign-up modes apply to new requests while existing accounts still work', async () => {
  const save = (settings: object) => admin.call('PUT', '/api/account-settings', settings);
  expect(
    (
      await save({
        mode: 'email_domains',
        domains: ['shop.example'],
        passwordMinLength: 8,
        signInTriesPerAccount: 2,
      })
    ).status,
  ).toBe(200);
  expect((await signUp('a@other.example', newPassword())).body).toMatchObject({
    code: 'domain_not_allowed',
  });
  const email = 'allowed@shop.example',
    password = newPassword();
  for (const weak of ['short', 'password']) expect((await signUp(email, weak)).status).toBe(400);
  await signUp(email, password);
  await confirm(visitor(), await confirmation(email), password);
  await save({ mode: 'invitation_only' });
  expect((await signUp(email, password)).body).toMatchObject({ code: 'sign_up_closed' });
  expect((await visitor().signIn(email, password)).status).toBe(204);
  for (let i = 0; i < 2; i++)
    expect((await visitor().signIn(email, newPassword())).status).toBe(401);
  expect((await visitor().signIn(email, password)).status).toBe(429);
});
