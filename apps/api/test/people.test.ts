import { containsRow } from './contains-row.js';
import { Database } from '../src/database/database.js';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { z } from 'zod';
import {
  adminEmail,
  hoursLater,
  newPassword,
  Platform,
  usePasswordLink,
  versionsToRun,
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
    .parse((await admin.call('POST', `/api/invitations/${id}/send-again`)).body);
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
    .parse((await person.call('GET', '/api/account')).body);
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
  expect((await person.call('GET', '/api/session')).status).toBe(403);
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

test('hand-over lists both saved libraries, excluding profiles and combined configs', async () => {
  const owned = await admin.call(
    'GET',
    '/api/accounts/' + (await accountId(adminEmail)) + '/owned',
  );
  const kinds = z
    .object({ items: z.array(z.object({ kind: z.string() })) })
    .parse(owned.body)
    .items.map((item) => item.kind);
  expect(kinds).not.toContain('agent');
  expect(kinds).not.toContain('profile');
  expect(kinds).not.toContain('config');
  expect(kinds).toEqual(expect.arrayContaining(['model_config', 'harness_config', 'task']));
  const account = '/api/accounts/' + (await accountId(adminEmail));
  for (const kind of ['config', 'profile']) {
    const refused = await admin.call('POST', account + '/hand-over', {
      toAccountId: await accountId('engineer@test.example'),
      items: [{ kind, id: projectId }],
    });
    expect(refused.status).toBe(400);
  }
});

test('sharing checks both parties and sends only a message and a sign-in protected page link', async () => {
  const reviewer = visitor();
  await reviewer.signIn('reviewer@test.example', password);
  const root = '/api/projects/' + projectId;
  const versions = await versionsToRun(admin, projectId);
  const trial = idSchema.parse((await admin.call('POST', root + '/trials', versions)).body);
  const experiment = idSchema.parse(
    (await admin.call('POST', root + '/experiments', { name: 'Private result' })).body,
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
      .parse((await admin.call('GET', list)).body)
      .map((p) => p.id);
    expect(choices).toContain(toAccountId);
    if (type === 'task') {
      const engineers = z
        .array(idSchema)
        .parse((await admin.call('GET', list + '&role=engineer')).body)
        .map((p) => p.id);
      expect(engineers).toContain(await accountId('engineer@test.example'));
      expect(engineers).not.toContain(toAccountId);
    }
    const input = { type, id, message, toAccountId };
    if (type === 'trial' || type === 'report') {
      expect(choices).not.toContain(reviewerId);
      expect(
        (await admin.call('POST', root + '/shares', { ...input, toAccountId: reviewerId })).status,
      ).toBe(422);
      expect((await reviewer.call('GET', list)).status).toBe(403);
      expect((await reviewer.call('POST', root + '/shares', input)).status).toBe(403);
    }
    expect(
      (await admin.call('POST', root + '/shares', { ...input, message: 'x'.repeat(501) })).status,
    ).toBe(400);
    if (type === 'trial') {
      const recipient = visitor();
      await recipient.signIn(to, password);
      for (const on of [false, true]) {
        expect(
          (await recipient.call('PUT', '/api/account/emails', [{ kind: 'shared_page', on }]))
            .status,
        ).toBe(200);
        if (!on) expect((await admin.call('POST', root + '/shares', input)).status).toBe(422);
      }
    }
    const sent = await admin.call('POST', root + '/shares', input);
    expect(sent.status).toBe(202);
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
    const status = root + '/shares/' + idSchema.parse(sent.body).id;
    await expect
      .poll(async () => (await admin.call('GET', status)).body)
      .toMatchObject({ state: 'sent' });
    expect((await reviewer.call('GET', status)).status).toBe(404);
  }
  const account = '/api/accounts/' + reviewerId;
  expect((await admin.call('GET', account + '/owned')).body).toMatchObject({
    openReviews: [{ id: review.id, projectId }],
  });
  expect((await admin.call('POST', account + '/deactivate')).status).toBe(204);
  const reviewPath = root + '/reviews/' + review.id;
  expect((await admin.call('GET', reviewPath)).body).toMatchObject({
    state: 'declined',
    reviewerId: null,
    declineReason: 'The reviewer’s account was deactivated.',
  });
  expect((await admin.call('GET', account + '/owned')).body).toMatchObject({ openReviews: [] });
  const assign = () => admin.call('PUT', reviewPath + '/reviewer', { reviewerId });
  expect((await assign()).status).toBe(409);
  expect((await admin.call('POST', account + '/activate')).status).toBe(204);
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
  expect((await admin.call('POST', account + '/activate')).status).toBe(204);
  await reviewer.signIn('reviewer@test.example', password);
  expect((await visitor().call('GET', root + '/trials/' + trial.id)).status).toBe(401);
  expect((await reviewer.call('GET', root + '/trials/' + trial.id)).status).toBe(403);
});

test('a copy of Engineer can be invited and changes take effect on the same session', async () => {
  const list = z.array(z.object({ id: z.string(), grants: z.record(z.string(), z.string()) }));
  const engineer = list
    .parse((await admin.call('GET', '/api/roles')).body)
    .find((r) => r.id === 'engineer');
  if (!engineer) throw new Error('Missing built-in role');
  const name = 'Project operator';
  const { id: role } = idSchema.parse(
    (await admin.call('POST', '/api/roles', { name, grants: engineer.grants })).body,
  );
  const email = 'operator@shop.example';
  const { link } = z
    .object({ link: z.string() })
    .parse((await admin.call('POST', '/api/invitations', { email, projectId, role })).body);
  expect((await read(link)).body).toMatchObject({ roleName: name });
  expect((await admin.call('GET', '/api/activity?action=invited')).body).toMatchObject({
    entries: containsRow({ targetName: email, detail: name }),
  });
  expect((await admin.call('DELETE', '/api/roles/' + role)).status).toBe(409);
  const person = visitor();
  expect(
    (
      await person.call('POST', '/api/invitation/use', {
        name: 'Operator',
        token: tokenIn(link, 'invitation'),
        password,
      })
    ).status,
  ).toBe(204);
  const path = '/api/projects/' + projectId + '/experiments';
  expect((await person.call('GET', path)).status).toBe(200);
  expect((await admin.call('PUT', '/api/roles/' + role, { name, grants: {} })).status).toBe(200);
  expect((await person.call('GET', path)).status).toBe(403);
  expect((await person.call('GET', '/api/projects/' + projectId)).status).toBe(200);
});
