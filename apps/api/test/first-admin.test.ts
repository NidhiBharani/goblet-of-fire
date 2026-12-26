import type { INestApplication } from '@nestjs/common';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  adminEmail,
  hoursLater,
  linkToken,
  newPassword,
  Platform,
  usePasswordLink,
  Visitor,
} from './platform.js';

let platform: Platform;
let app: INestApplication;
let origin: string;

beforeEach(async () => {
  platform = await Platform.start();
  ({ app, origin } = await platform.startApi());
});

afterEach(async () => {
  vi.useRealTimers();
  await app.close();
  await platform.stop();
});

test('the first admin sets a password from the link in the setup log and is signed in', async () => {
  const log = await platform.setUp();
  const visitor = new Visitor(origin);
  const token = linkToken(log);

  expect(log).toContain(adminEmail);
  expect(await visitor.call('POST', '/api/password-link/read', { token })).toEqual({
    status: 200,
    body: { email: adminEmail, passwordMinLength: 12 },
  });

  const password = newPassword();
  expect((await usePasswordLink(visitor, log, password)).status).toBe(204);
  expect(await visitor.call('GET', '/api/session')).toMatchObject({
    status: 200,
    body: { account: { name: 'Mara', email: adminEmail }, roles: ['admin'] },
  });

  const elsewhere = new Visitor(origin);
  expect((await elsewhere.signIn(adminEmail, password)).status).toBe(204);
  expect((await elsewhere.call('GET', '/api/session')).status).toBe(200);
});

test('starting twice at once makes one admin and one link', async () => {
  const logs = await Promise.all([platform.setUp(), platform.setUp()]);

  expect(logs.filter((log) => linkToken(log) !== undefined)).toHaveLength(1);
});

test('restarting never makes another admin, even for another address', async () => {
  const visitor = new Visitor(origin);
  const password = newPassword();
  await usePasswordLink(visitor, await platform.setUp(), password);

  const log = await platform.setUp({ env: { ADMIN_EMAIL: 'other@shop.example' } });

  expect(log).toBe('');
  expect((await visitor.signIn('other@shop.example', password)).status).toBe(401);
  expect((await visitor.signIn(adminEmail, password)).status).toBe(204);
});

test('the link works once, even when it is used twice at the same moment', async () => {
  const log = await platform.setUp();
  const first = newPassword();
  const second = newPassword();

  const answers = await Promise.all([
    usePasswordLink(new Visitor(origin), log, first),
    usePasswordLink(new Visitor(origin), log, second),
  ]);

  expect(answers.map(({ status }) => status).sort()).toEqual([204, 410]);
  const [kept, lost] = answers[0].status === 204 ? [first, second] : [second, first];
  expect((await new Visitor(origin).signIn(adminEmail, kept)).status).toBe(204);
  expect((await new Visitor(origin).signIn(adminEmail, lost)).status).toBe(401);

  const token = linkToken(log);
  const later = await new Visitor(origin).call('POST', '/api/password-link/read', { token });
  expect(later.status).toBe(410);
  expect((await usePasswordLink(new Visitor(origin), log, newPassword())).status).toBe(410);
});

test('the link still works just before 24 hours, and a restart until then keeps it', async () => {
  const log = await platform.setUp();
  hoursLater(23.9);

  const restart = await platform.setUp();

  expect(linkToken(restart)).toBeUndefined();
  expect(restart).toContain('--new-link');
  expect((await usePasswordLink(new Visitor(origin), log, newPassword())).status).toBe(204);
});

test('after 24 hours the link stops, and a restart writes a new one', async () => {
  const log = await platform.setUp();
  hoursLater(24.1);
  expect((await usePasswordLink(new Visitor(origin), log, newPassword())).status).toBe(410);

  const restart = await platform.setUp();

  expect((await usePasswordLink(new Visitor(origin), log, newPassword())).status).toBe(410);
  expect((await usePasswordLink(new Visitor(origin), restart, newPassword())).status).toBe(204);
});

test('how long the link lasts is a setting', async () => {
  const log = await platform.setUp({ env: { FIRST_ADMIN_LINK_HOURS: '1' } });
  hoursLater(1.1);

  expect((await usePasswordLink(new Visitor(origin), log, newPassword())).status).toBe(410);
});

test('a lost link is replaced on request, and the lost one stops', async () => {
  const lost = await platform.setUp();
  const replacement = await platform.setUp({ newLink: true });

  expect((await usePasswordLink(new Visitor(origin), lost, newPassword())).status).toBe(410);
  expect((await usePasswordLink(new Visitor(origin), replacement, newPassword())).status).toBe(204);
});

test.each([
  { password: 'elevenchars', reason: 'Use at least 12 characters.' },
  {
    password: 'Qwerty123456',
    reason: 'This password is on a list of common passwords. Choose another.',
  },
])('refuses "$password" with the reason, and the link still works', async (weak) => {
  const log = await platform.setUp();
  const visitor = new Visitor(origin);

  expect(await usePasswordLink(visitor, log, weak.password)).toMatchObject({
    status: 400,
    body: { message: weak.reason },
  });
  expect((await visitor.call('GET', '/api/session')).status).toBe(401);
  expect((await usePasswordLink(visitor, log, newPassword())).status).toBe(204);
});
