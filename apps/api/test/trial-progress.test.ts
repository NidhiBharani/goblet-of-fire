import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { versionsToRun, Visitor, type StartedApi, startApi } from './platform.js';

let api: StartedApi;
let admin: Visitor;
let project: string;

beforeAll(async () => {
  api = await startApi();
  ({ admin, projectId: project } = api);
});

afterAll(() => api.stop());

async function startTrial(): Promise<string> {
  const versions = await versionsToRun(admin, project);
  const { body } = await admin.call('POST', `/api/projects/${project}/trials`, versions);
  return z.object({ id: z.string() }).parse(body).id;
}

const progressOf = (id: string) => `/api/projects/${project}/trials/${id}/progress`;

test.each(['not-an-id', '00000000-0000-7000-8000-000000000000'])(
  'a trial that does not exist (%s) has no stream',
  async (id) => {
    await admin.ok(404, 'GET', progressOf(id));
  },
);

test('missing chats and experiments return 404 before streaming', async () => {
  const root = '/api/projects/' + project;
  const id = '00000000-0000-4000-8000-000000000000';
  await admin.ok(404, 'GET', root + '/chats/' + id + '/progress');
  await admin.ok(404, 'GET', root + '/experiments/' + id + '/progress/stream');
});

test('the API closes while a stream is open, and the stream ends', async () => {
  const other = await api.platform.startApi();
  const visitor = new Visitor(other.origin);
  visitor.cookie = admin.cookie;
  const progress = visitor.follow(progressOf(await startTrial()));
  const queued = { state: 'queued', result: null, attempt: null, traceEvents: 0 };
  expect((await progress.next()).value).toEqual({ type: 'message', data: queued });

  await other.app.close();

  expect(await progress.next()).toEqual({ value: undefined, done: true });
});
