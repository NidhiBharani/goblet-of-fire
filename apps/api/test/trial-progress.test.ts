import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { newPassword, Platform, usePasswordLink, versionsToRun, Visitor } from './platform.js';

let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;
let project: string;

beforeAll(async () => {
  platform = await Platform.start();
  const started = await platform.startApi();
  ({ app } = started);
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  const { body } = await admin.call('GET', '/api/session');
  const { projects } = z.object({ projects: z.array(z.object({ id: z.string() })) }).parse(body);
  project = projects[0]?.id ?? '';
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

async function startTrial(): Promise<string> {
  const versions = await versionsToRun(admin, project);
  const { body } = await admin.call('POST', `/api/projects/${project}/trials`, versions);
  return z.object({ id: z.string() }).parse(body).id;
}

const progressOf = (id: string) => `/api/projects/${project}/trials/${id}/progress`;

test.each(['not-an-id', '00000000-0000-7000-8000-000000000000'])(
  'a trial that does not exist (%s) has no stream',
  async (id) => {
    expect((await admin.call('GET', progressOf(id))).status).toBe(404);
  },
);

test('missing chats and experiments return 404 before streaming', async () => {
  const root = '/api/projects/' + project;
  const id = '00000000-0000-4000-8000-000000000000';
  expect((await admin.call('GET', root + '/chats/' + id + '/progress')).status).toBe(404);
  expect((await admin.call('GET', root + '/experiments/' + id + '/progress/stream')).status).toBe(
    404,
  );
});

test('the API closes while a stream is open, and the stream ends', async () => {
  const other = await platform.startApi();
  const visitor = new Visitor(other.origin);
  visitor.cookie = admin.cookie;
  const progress = visitor.follow(progressOf(await startTrial()));
  const queued = { state: 'queued', result: null, attempt: null, traceEvents: 0 };
  expect((await progress.next()).value).toEqual({ type: 'message', data: queued });

  await other.app.close();

  expect(await progress.next()).toEqual({ value: undefined, done: true });
});
