import { Database } from '../src/database/database.js';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { newPassword, Platform, usePasswordLink, Visitor } from './platform.js';
import { startInbox } from './services.js';
import { readMail } from './inbox.js';
import { emailKinds } from '../src/email/email.schema.js';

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
afterAll(async () => {
  await api.app.close();
  await platform.stop();
  await inbox.stop();
});

test('local inbox, write-only credentials, a server error and retry without losing an invitation', async () => {
  const to = 'invite@mail.example';
  const send = () => admin.call('POST', '/api/mail-server/test', { to });
  const server = {
    host: inbox.host,
    port: inbox.port,
    security: 'none',
    username: '',
    from: 'team@mail.example',
  };
  expect((await admin.call('GET', '/api/mail-server')).body).toMatchObject({
    ...server,
    from: 'goblet@localhost.example',
    testInbox: true,
  });
  expect((await send()).body).toEqual({ success: true });
  expect(await readMail(inbox.url, to, 'Goblet of Fire mail test')).toContain('accepted');
  const password = newPassword();
  const refusal = await admin.call('PUT', '/api/mail-server', { ...server, password });
  expect(z.object({ message: z.string() }).parse(refusal.body).message).toContain('SECRETS_KEY');
  const keyed = await platform.startApi({
    env: { SECRETS_KEY: newPassword() + newPassword() + newPassword().slice(0, 16) },
  });
  try {
    const same = new Visitor(keyed.origin);
    same.cookie = admin.cookie;
    for (const method of ['PUT', 'GET']) {
      const answer = await same.call(
        method,
        '/api/mail-server',
        method === 'PUT' ? { ...server, password } : undefined,
      );
      expect(answer.body).toEqual({ ...server, testInbox: false, passwordSet: true });
    }
  } finally {
    await keyed.app.close();
  }
  await admin.call('PUT', '/api/mail-server', { ...server, port: 1, password: '' });
  const failed = z
    .object({ success: z.literal(false), error: z.string() })
    .parse((await send()).body);
  expect(failed.error).toMatch(/refused/i);
  expect((await admin.call('POST', '/api/invitations', { email: to, admin: true })).status).toBe(
    201,
  );
  const rows = async () =>
    z
      .array(
        z
          .object({
            id: z.string(),
            tries: z.number(),
            state: z.string(),
            lastError: z.string().nullable(),
          })
          .loose(),
      )
      .parse((await admin.call('GET', '/api/emails')).body);
  await expect
    .poll(async () => (await rows())[0]?.tries, { timeout: 15000 })
    .toBeGreaterThanOrEqual(2);
  const [row] = await rows();
  expect(row?.state).toBe('waiting');
  expect(row?.lastError).toMatch(/refused/i);
  expect(row).not.toHaveProperty('text');
  await admin.call('PUT', '/api/mail-server', server);
  expect((await admin.call('POST', `/api/emails/${row?.id ?? ''}/send-again`)).status).toBe(202);
  expect(await readMail(inbox.url, to, 'Invitation to Goblet of Fire')).toContain('/invitation/');
  await expect.poll(async () => (await rows())[0]?.state).toBe('sent');
});

test('all thirteen email kinds have wording and only the four account kinds are required', () => {
  expect(Object.keys(emailKinds)).toHaveLength(13);
  expect(
    Object.entries(emailKinds)
      .filter(([, kind]) => kind.required)
      .map(([name]) => name),
  ).toEqual(['email_confirmation', 'password_reset', 'invitation', 'access_change']);
  for (const kind of Object.values(emailKinds)) {
    expect(kind.subject).toBeTruthy();
    expect(kind.intro).toBeTruthy();
  }
});

test('mail preferences belong to the signed-in account and required emails stay on', async () => {
  const path = '/api/account/emails';
  for (const kind of ['email_confirmation', 'password_reset', 'invitation', 'access_change']) {
    expect((await admin.call('PUT', path, [{ kind, on: false }])).status).toBe(400);
  }
  for (const on of [false, true]) {
    const changed = await admin.call('PUT', path, [{ kind: 'access_request', on }]);
    expect(changed.status).toBe(200);
    expect((await admin.call('GET', path)).body).toContainEqual({
      kind: 'access_request',
      required: false,
      on,
    });
  }
  expect(
    (
      await admin.call('PUT', path, [
        { kind: 'access_request', on: false, accountId: crypto.randomUUID() },
      ])
    ).status,
  ).toBe(400);
});

test('activity lists settings and sign-ins without mail credentials and refuses rewriting history', async () => {
  const activity = await admin.call('GET', '/api/activity?action=setting_changed');
  expect(activity.body).toMatchObject({
    entries: expect.arrayContaining([
      expect.objectContaining({ targetName: 'Mail server', detail: '' }),
    ]),
  });
  expect(JSON.stringify(activity.body)).not.toContain('password');
  expect((await admin.call('GET', '/api/activity?action=signed_in')).body).toMatchObject({
    entries: expect.arrayContaining([expect.objectContaining({ action: 'signed_in' })]),
  });
  const db = api.app.get(Database);
  await expect(db.$executeRaw`UPDATE "ActivityEntry" SET detail='changed'`).rejects.toThrow();
  await expect(db.$executeRaw`DELETE FROM "ActivityEntry"`).rejects.toThrow();
});
