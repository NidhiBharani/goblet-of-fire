import { containsRow } from './contains-row.js';
import { Database } from '../src/database/database.js';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { z } from 'zod';
import {
  adminEmail,
  hoursLater,
  newPassword,
  versionsToRun,
  Visitor,
  type StartedApi,
  startApi,
} from './platform.js';
import { readMail, tokenIn } from './inbox.js';
import { startInbox } from './services.js';

let inbox: Awaited<ReturnType<typeof startInbox>>;
let api: StartedApi;
let admin: Visitor;
let projectId: string;
const password = newPassword();
const visitor = () => new Visitor(api.origin);
const idSchema = z.object({ id: z.string() });
const accounts = async () =>
  z
    .array(idSchema.extend({ email: z.string(), state: z.string(), lastAdmin: z.boolean() }))
    .parse(await admin.read('GET', '/api/accounts'));
async function accountId(email: string) {
  const person = (await accounts()).find((p) => p.email === email);
  if (!person) throw new Error('Missing account');
  return person.id;
}
beforeAll(async () => {
  inbox = await startInbox();
  api = await startApi({
    INBOX_HOST: inbox.host,
    INBOX_SMTP_PORT: String(inbox.port),
    TEST_ACCOUNTS_PASSWORD: password,
  });
  ({ admin, projectId } = api);
});
afterEach(() => {
  vi.useRealTimers();
});
afterAll(async () => {
  await api.stop();
  await inbox.stop();
});

const invite = async (email: string) =>
  idSchema
    .extend({ link: z.string() })
    .parse(await admin.read('POST', '/api/invitations', { email, projectId, role: 'author' }));
const read = (link: string) =>
  visitor().call('POST', '/api/invitation/read', { token: tokenIn(link, 'invitation') });
const status = async (id: string) =>
  z
    .array(idSchema.extend({ state: z.string() }))
    .parse(await admin.read('GET', '/api/invitations'))
    .find((row) => row.id === id)?.state;

async function expectGone(link: string, reason: RegExp) {
  const response = await read(link);
  expect(response.status).toBe(410);
  expect(z.object({ message: z.string() }).parse(response.body).message).toMatch(reason);
}

test('invitation arrives, can be replaced, and confirms the new author once', async () => {
  const email = 'author@shop.example';
  const { id, link } = await invite(email);
  expect(await status(id)).toBe('sent');
  const message = await readMail(inbox.url, email, 'Invitation to Goblet of Fire');
  expect(message).toContain('invited you as Author in Sample project');
  expect(message.includes(link)).toBe(true);
  expect((await read(link)).body).toMatchObject({
    project: 'Sample project',
    role: 'author',
    email,
  });
  const fresh = z
    .object({ link: z.string() })
    .parse(await admin.read('POST', `/api/invitations/${id}/send-again`));
  await expectGone(link, /Mara/);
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
  const profile = z
    .object({ state: z.string(), confirmedAt: z.iso.datetime() })
    .parse(await person.read('GET', '/api/account'));
  expect(profile.state).toBe('active');
  expect((await person.call('GET', '/api/session')).body).toMatchObject({ roles: ['author'] });
  expect(
    (await admin.call('POST', '/api/invitations', { email, projectId, role: 'engineer' })).body,
  ).toEqual({ outcome: 'role_added' });
  expect((await person.call('GET', '/api/session')).body).toMatchObject({
    projects: [{ permissions: { 'task.edit': 'yes', 'experiment.run': 'yes' } }],
  });
  expect(await readMail(inbox.url, email, 'Account access', 1)).toContain(
    'given the Engineer role',
  );
  const path = `/api/projects/${projectId}/people/${await accountId(email)}`;
  await admin.call('PUT', path, { roles: ['reviewer'] });
  expect((await person.call('GET', '/api/session')).body).toMatchObject({ roles: ['reviewer'] });
  expect(await readMail(inbox.url, email, 'Account access', 2)).toContain(
    'Sample project: Reviewer',
  );
  await admin.call('PUT', path, { roles: [] });
  await person.ok(403, 'GET', '/api/session');
  expect(await readMail(inbox.url, email, 'Account access', 3)).toContain('none');
});

test('cancelled and expired invitations name the inviter', async () => {
  const first = await invite('cancel@shop.example');
  await admin.call('DELETE', '/api/invitations/' + first.id);
  expect(await status(first.id)).toBe('cancelled');
  await expectGone(first.link, /cancelled.*Mara/);
  const second = await invite('expire@shop.example');
  hoursLater(167);
  expect((await read(second.link)).status).toBe(200);
  hoursLater(2);
  await expectGone(second.link, /expired.*Mara/);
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
  await admin.ok(204, 'POST', '/api/accounts/' + (await accountId(email)) + '/decline');
  await person.ok(401, 'GET', '/api/account');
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
  const { id } = idSchema.parse(await owner.read('POST', experiments, { name: 'Hand over' }));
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
  await admin.ok(204, 'POST', path + '/deactivate');
  await owner.ok(401, 'GET', '/api/account');
  expect((await visitor().signIn(email, password)).status).toBe(401);
  expect((await next.call('GET', experiments + '/' + id)).body).toMatchObject({
    owner: { id: toAccountId },
    createdBy: { name: 'Engineer' },
  });
  await admin.call('POST', path + '/activate');
  await owner.ok(401, 'GET', '/api/account');
  expect((await owner.signIn(email, password)).status).toBe(204);
});

test('hand-over lists both saved libraries, without the private configs of experiments', async () => {
  const owned = await admin.call(
    'GET',
    '/api/accounts/' + (await accountId(adminEmail)) + '/owned',
  );
  const kinds = z
    .object({ items: z.array(z.object({ kind: z.string() })) })
    .parse(owned.body)
    .items.map((item) => item.kind);
  expect(kinds).not.toContain('config');
  expect(kinds).toEqual(expect.arrayContaining(['model_config', 'harness_config', 'task']));
  const account = '/api/accounts/' + (await accountId(adminEmail));
  await admin.ok(400, 'POST', account + '/hand-over', {
    toAccountId: await accountId('engineer@test.example'),
    items: [{ kind: 'config', id: projectId }],
  });
});

test('sharing checks both parties and sends only a message and a sign-in protected page link', async () => {
  const reviewer = visitor();
  await reviewer.signIn('reviewer@test.example', password);
  const root = '/api/projects/' + projectId;
  const versions = await versionsToRun(admin, projectId);
  const trial = idSchema.parse(await admin.read('POST', root + '/trials', versions));
  const experiment = idSchema.parse(
    await admin.read('POST', root + '/experiments', { name: 'Private result' }),
  );
  const to = 'author@test.example';
  const toAccountId = await accountId(to);
  const reviewerId = await accountId('reviewer@test.example');
  const message = 'Please take a look';
  const db = api.app.get(Database);
  const version = await db.taskVersion.findUniqueOrThrow({ where: { id: versions.taskVersionId } });
  const review = await db.taskReview.create({
    data: {
      projectId,
      taskId: version.taskId,
      versionId: version.id,
      reviewerId,
      authorId: toAccountId,
      mode: 'human_only',
      state: 'open',
      record: {},
    },
  });
  const targets = [
    { type: 'trial', id: trial.id, path: 'trials/' + trial.id },
    { type: 'report', id: experiment.id, path: 'experiments/' + experiment.id + '/report' },
    { type: 'task', id: versions.taskVersionId, path: 'tasks/' + versions.taskVersionId },
    { type: 'review', id: review.id, path: 'reviews/' + review.id },
  ];
  let skip = 0;
  for (const { type, id, path } of targets) {
    const list = root + '/share-recipients?type=' + type + '&id=' + id;
    const choices = z
      .array(idSchema)
      .parse(await admin.read('GET', list))
      .map((p) => p.id);
    expect(choices).toContain(toAccountId);
    if (type === 'task') {
      const engineers = z
        .array(idSchema)
        .parse(await admin.read('GET', list + '&role=engineer'))
        .map((p) => p.id);
      expect(engineers).toContain(await accountId('engineer@test.example'));
      expect(engineers).not.toContain(toAccountId);
    }
    const input = { type, id, message, toAccountId };
    if (type === 'trial' || type === 'report') {
      expect(choices).not.toContain(reviewerId);
      await admin.ok(422, 'POST', root + '/shares', { ...input, toAccountId: reviewerId });
      await reviewer.ok(403, 'GET', list);
      await reviewer.ok(403, 'POST', root + '/shares', input);
    }
    await admin.ok(400, 'POST', root + '/shares', { ...input, message: 'x'.repeat(501) });
    if (type === 'trial') {
      const recipient = visitor();
      await recipient.signIn(to, password);
      for (const on of [false, true]) {
        await recipient.ok(200, 'PUT', '/api/account/emails', [{ kind: 'shared_page', on }]);
        if (!on) await admin.ok(422, 'POST', root + '/shares', input);
      }
    }
    const sent = await admin.ok(202, 'POST', root + '/shares', input);
    const text = await readMail(inbox.url, to, 'Page shared with you', skip++);
    const link = root.replace('/api', '') + '/' + (path || 'reviews/' + id);
    expect(text.replaceAll('\r', '').trim()).toBe(
      'Sign in to open the shared page.\n\nMara shared a ' +
        type +
        ' with you.\n' +
        message +
        '\nhttp://localhost:8080' +
        link,
    );
    const status = root + '/shares/' + idSchema.parse(sent).id;
    await expect
      .poll(async () => (await admin.call('GET', status)).body)
      .toMatchObject({ state: 'sent' });
    await reviewer.ok(404, 'GET', status);
  }
  const account = '/api/accounts/' + reviewerId;
  expect((await admin.call('GET', account + '/owned')).body).toMatchObject({
    openReviews: [{ id: review.id, projectId }],
  });
  await admin.ok(204, 'POST', account + '/deactivate');
  const reviewPath = root + '/reviews/' + review.id;
  expect((await admin.call('GET', reviewPath)).body).toMatchObject({
    state: 'declined',
    reviewerId: null,
    declineReason: 'The reviewer’s account was deactivated.',
  });
  expect((await admin.call('GET', account + '/owned')).body).toMatchObject({ openReviews: [] });
  const assign = () => admin.call('PUT', reviewPath + '/reviewer', { reviewerId });
  expect((await assign()).status).toBe(409);
  await admin.ok(204, 'POST', account + '/activate');
  expect(await assign()).toMatchObject({ status: 200, body: { state: 'open', reviewerId } });
  await admin.call('POST', account + '/deactivate');
  await admin.call('POST', account + '/activate');
  const [assignment, deactivation] = await Promise.all([
    assign(),
    admin.call('POST', account + '/deactivate'),
  ]);
  expect([200, 409]).toContain(assignment.status);
  expect(deactivation.status).toBe(204);
  expect((await admin.call('GET', reviewPath)).body).toMatchObject({
    state: 'declined',
    reviewerId: null,
  });
  await admin.ok(204, 'POST', account + '/activate');
  await reviewer.signIn('reviewer@test.example', password);
  await visitor().ok(401, 'GET', root + '/trials/' + trial.id);
  await reviewer.ok(403, 'GET', root + '/trials/' + trial.id);
});

test('a copy of Engineer can be invited and changes take effect on the same session', async () => {
  const list = z.array(z.object({ id: z.string(), grants: z.record(z.string(), z.string()) }));
  const engineer = list
    .parse(await admin.read('GET', '/api/roles'))
    .find((r) => r.id === 'engineer');
  if (!engineer) throw new Error('Missing built-in role');
  const name = 'Project operator';
  const { id: role } = idSchema.parse(
    await admin.read('POST', '/api/roles', { name, grants: engineer.grants }),
  );
  const email = 'operator@shop.example';
  const { link } = z
    .object({ link: z.string() })
    .parse(await admin.read('POST', '/api/invitations', { email, projectId, role }));
  expect((await read(link)).body).toMatchObject({ roleName: name });
  expect((await admin.call('GET', '/api/activity?action=invited')).body).toMatchObject({
    entries: containsRow({ targetName: email, detail: name }),
  });
  await admin.ok(409, 'DELETE', '/api/roles/' + role);
  const person = visitor();
  await person.ok(204, 'POST', '/api/invitation/use', {
    name: 'Operator',
    token: tokenIn(link, 'invitation'),
    password,
  });
  const path = '/api/projects/' + projectId + '/experiments';
  await person.ok(200, 'GET', path);
  await admin.ok(200, 'PUT', '/api/roles/' + role, { name, grants: {} });
  await person.ok(403, 'GET', path);
  await person.ok(200, 'GET', '/api/projects/' + projectId);
});
