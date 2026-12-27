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
let projectId: string;
const password = newPassword();
const visitor = () => new Visitor(api.origin);
const idSchema = z.object({ id: z.string() });
const accounts = async () =>
  z
    .array(idSchema.extend({ email: z.string(), state: z.string(), lastAdmin: z.boolean() }))
    .parse((await admin.call('GET', '/api/accounts')).body);
async function accountId(email: string) {
  const person = (await accounts()).find((p) => p.email === email);
  if (!person) throw new Error('Missing account');
  return person.id;
}
beforeAll(async () => {
  inbox = await startInbox();
  platform = await Platform.start({
    INBOX_HOST: inbox.host,
    INBOX_SMTP_PORT: String(inbox.port),
    TEST_ACCOUNTS_PASSWORD: password,
  });
  api = await platform.startApi();
  admin = visitor();
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  projectId =
    z.object({ projects: z.array(idSchema) }).parse((await admin.call('GET', '/api/session')).body)
      .projects[0]?.id ?? '';
});
afterEach(() => {
  vi.useRealTimers();
});
afterAll(async () => {
  await api.app.close();
  await platform.stop();
  await inbox.stop();
});

const invite = async (email: string) =>
  idSchema
    .extend({ link: z.string() })
    .parse(
      (await admin.call('POST', '/api/invitations', { email, projectId, role: 'author' })).body,
    );
const read = (link: string) =>
  visitor().call('POST', '/api/invitation/read', { token: tokenIn(link, 'invitation') });
const status = async (id: string) =>
  z
    .array(idSchema.extend({ state: z.string() }))
    .parse((await admin.call('GET', '/api/invitations')).body)
    .find((row) => row.id === id)?.state;

test('invitation arrives, can be replaced, and confirms the new author once', async () => {
  const email = 'author@shop.example';
  const { id, link } = await invite(email);
  expect(await status(id)).toBe('sent');
  const message = await readMail(inbox.url, email, 'Invitation to Goblet of Fire');
  expect(message.includes(link)).toBe(true);
  expect((await read(link)).body).toMatchObject({
    project: 'Sample project',
    role: 'author',
    email,
  });
  const fresh = z
    .object({ link: z.string() })
    .parse((await admin.call('POST', `/api/invitations/${id}/send-again`)).body);
  expect(await read(link)).toMatchObject({
    status: 410,
    body: { message: expect.stringContaining('Mara') },
  });
  const person = visitor();
  const accept = () =>
    person.call('POST', '/api/invitation/use', {
      name: 'Lena',
      token: tokenIn(fresh.link, 'invitation'),
      password,
    });
  expect((await accept()).status).toBe(204);
  expect((await accept()).status).toBe(410);
  expect(await status(id)).toBe('accepted');
  expect((await person.call('GET', '/api/account')).body).toMatchObject({
    state: 'active',
    confirmedAt: expect.any(String),
  });
  expect((await person.call('GET', '/api/session')).body).toMatchObject({ roles: ['author'] });
  expect(
    (await admin.call('POST', '/api/invitations', { email, projectId, role: 'engineer' })).body,
  ).toEqual({ outcome: 'role_added' });
  expect((await person.call('GET', '/api/session')).body).toMatchObject({
    projects: [{ permissions: { 'task.edit': 'yes', 'experiment.run': 'yes' } }],
  });
  const path = `/api/projects/${projectId}/people/${await accountId(email)}`;
  await admin.call('PUT', path, { roles: ['reviewer'] });
  expect((await person.call('GET', '/api/session')).body).toMatchObject({ roles: ['reviewer'] });
  await admin.call('PUT', path, { roles: [] });
  expect((await person.call('GET', '/api/session')).status).toBe(403);
  expect(await readMail(inbox.url, email, 'Account access', 3)).toContain('none');
});

test('cancelled and expired invitations name the inviter', async () => {
  const first = await invite('cancel@shop.example');
  await admin.call('DELETE', '/api/invitations/' + first.id);
  expect(await status(first.id)).toBe('cancelled');
  expect(await read(first.link)).toMatchObject({
    status: 410,
    body: { message: expect.stringMatching(/cancelled.*Mara/) },
  });
  const second = await invite('expire@shop.example');
  hoursLater(167);
  expect((await read(second.link)).status).toBe(200);
  hoursLater(2);
  expect(await read(second.link)).toMatchObject({
    status: 410,
    body: { message: expect.stringMatching(/expired.*Mara/) },
  });
});

test('last admin is protected and a pending request can be declined', async () => {
  const path = '/api/accounts/' + (await accountId(adminEmail));
  expect((await accounts()).find((a) => a.email === adminEmail)?.lastAdmin).toBe(true);
  for (const response of [
    await admin.call('PUT', path + '/admin', { admin: false }),
    await admin.call('POST', path + '/deactivate'),
  ])
    expect(response).toMatchObject({ status: 409, body: { code: 'last_admin' } });
  const email = 'no-role@test.example';
  const person = visitor();
  await person.signIn(email, password);
  expect(
    (await admin.call('POST', '/api/accounts/' + (await accountId(email)) + '/decline')).status,
  ).toBe(204);
  expect((await person.call('GET', '/api/account')).status).toBe(401);
  expect(await readMail(inbox.url, email, 'Account access')).toContain('unable to approve');
});

test('hand-over moves Own, deactivation ends sessions and keeps the creator', async () => {
  const email = 'engineer@test.example',
    owner = visitor(),
    next = visitor();
  await owner.signIn(email, password);
  await next.signIn('second-engineer@test.example', password);
  const path = '/api/accounts/' + (await accountId(email));
  const experiments = `/api/projects/${projectId}/experiments`;
  const { id } = idSchema.parse(
    (await owner.call('POST', experiments, { name: 'Hand over' })).body,
  );
  const control = (v: Visitor) => v.call('POST', experiments + '/' + id + '/start', {});
  expect((await control(next)).status).toBe(403);
  expect((await admin.call('GET', path + '/owned')).body).toMatchObject({
    items: [{ kind: 'experiment', id, projectId }],
    openReviews: [],
  });
  const toAccountId = await accountId('second-engineer@test.example');
  const transfer = (item: string) =>
    admin.call('POST', item + '/hand-over', { items: [{ kind: 'experiment', id }], toAccountId });
  const membership = `/api/projects/${projectId}/people/${toAccountId}`;
  await admin.call('PUT', membership, { roles: [] });
  expect((await transfer(path)).status).toBe(409);
  await admin.call('PUT', membership, { roles: ['engineer'] });
  expect((await transfer(path)).status).toBe(204);
  expect((await control(owner)).status).toBe(403);
  expect((await control(next)).status).toBe(409);
  expect((await admin.call('POST', path + '/deactivate')).status).toBe(204);
  expect((await owner.call('GET', '/api/account')).status).toBe(401);
  expect((await visitor().signIn(email, password)).status).toBe(401);
  expect((await next.call('GET', experiments + '/' + id)).body).toMatchObject({
    owner: { id: toAccountId },
    createdBy: { name: 'Engineer' },
  });
  await admin.call('POST', path + '/activate');
  expect((await owner.call('GET', '/api/account')).status).toBe(401);
  expect((await owner.signIn(email, password)).status).toBe(204);
});

test('setup gives the admin the sample project items including profiles', async () => {
  const owned = await admin.call(
    'GET',
    '/api/accounts/' + (await accountId(adminEmail)) + '/owned',
  );
  const kinds = z
    .object({ items: z.array(z.object({ kind: z.string() })) })
    .parse(owned.body)
    .items.map((item) => item.kind);
  expect(kinds).toEqual(expect.arrayContaining(['agent', 'config', 'task', 'profile']));
});
