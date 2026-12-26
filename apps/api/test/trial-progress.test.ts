import type { NestExpressApplication } from '@nestjs/platform-express';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { Database } from '../src/database/database.js';
import type { TrialState } from '../src/trials/trial.schema.js';
import { newPassword, Platform, usePasswordLink, versionsToRun, Visitor } from './platform.js';

let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;
let project: string;
/** Only the orchestrator moves a trial on, and there is none here, so the tests do what it does. */
let database: Database;
let redis: Redis;

beforeAll(async () => {
  platform = await Platform.start();
  const started = await platform.startApi();
  ({ app } = started);
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  const { body } = await admin.call('GET', '/api/session');
  const { projects } = z.object({ projects: z.array(z.object({ id: z.string() })) }).parse(body);
  project = projects[0]?.id ?? '';
  database = new Database(platform.settings());
  redis = new Redis(platform.settings().redisUrl);
});

afterAll(async () => {
  redis.disconnect();
  await database.$disconnect();
  await app.close();
  await platform.stop();
});

async function startTrial(): Promise<string> {
  const versions = await versionsToRun(admin, project);
  const { body } = await admin.call('POST', `/api/projects/${project}/trials`, versions);
  return z.object({ id: z.string() }).parse(body).id;
}

const progressOf = (id: string) => `/api/projects/${project}/trials/${id}/progress`;

async function move(id: string, state: TrialState): Promise<void> {
  await database.trial.update({ where: { id }, data: { state } });
}

type Stream = ReturnType<Visitor['follow']>;

async function next(progress: Stream): Promise<unknown> {
  const { value, done } = await progress.next();
  return done ? 'ended' : value;
}

/** The next event that says something has changed. */
async function nextChange(progress: Stream): Promise<unknown> {
  for (;;) {
    const { value, done } = await progress.next();
    if (done) return 'ended';
    if (value.type === 'message') return value.data;
  }
}

const queued = { state: 'queued', result: null, attempt: null, traceEvents: 0 };

test('the stream says where a trial is, then each change, and ends with its result', async () => {
  const id = await startTrial();
  const progress = admin.follow(progressOf(id));
  expect(await nextChange(progress)).toEqual(queued);

  const attempt = await database.attempt.create({ data: { trialId: id, number: 1 } });
  await move(id, 'running');
  await redis.publish('trial-changes', JSON.stringify({ trialId: id, state: 'running' }));
  const running = { state: 'running', result: null, attempt: 1, traceEvents: 0 };
  expect(await nextChange(progress)).toEqual(running);

  await database.traceEvent.create({ data: { attemptId: attempt.id, position: 1, event: {} } });
  await redis.publish('trace-changes', JSON.stringify({ trialId: id }));
  expect(await nextChange(progress)).toEqual({ ...running, traceEvents: 1 });

  await database.attempt.update({
    where: { id: attempt.id },
    data: { state: 'graded', ending: 'passed' },
  });
  await move(id, 'graded');
  await redis.publish('trial-changes', JSON.stringify({ trialId: id, state: 'graded' }));
  expect(await nextChange(progress)).toEqual({
    state: 'graded',
    result: 'passed',
    attempt: 1,
    traceEvents: 1,
  });
  expect(await nextChange(progress)).toBe('ended');
});

test('a change that Redis never told of is sent too, and a quiet stream says it is still there', async () => {
  const id = await startTrial();
  const progress = admin.follow(progressOf(id));
  expect(await next(progress)).toEqual({ type: 'message', data: queued });

  expect(await next(progress)).toEqual({ type: 'unchanged', data: queued });
  await move(id, 'running');

  expect(await nextChange(progress)).toMatchObject({ state: 'running' });
  await progress.return(undefined);
});

test('what is published about other trials, or makes no sense, changes nothing', async () => {
  const id = await startTrial();
  const progress = admin.follow(progressOf(id));
  await next(progress);

  await redis.publish('trial-changes', 'not JSON');
  await redis.publish('trial-changes', JSON.stringify({ trialId: await startTrial() }));
  await move(id, 'running');
  await redis.publish('trial-changes', JSON.stringify({ trialId: id, state: 'running' }));

  expect(await next(progress)).toMatchObject({ type: 'message', data: { state: 'running' } });
  await progress.return(undefined);
});

test.each(['not-an-id', '00000000-0000-7000-8000-000000000000'])(
  'a trial that does not exist (%s) has no stream',
  async (id) => {
    expect((await admin.call('GET', progressOf(id))).status).toBe(404);
  },
);

test('the API closes while a stream is open, and the stream ends', async () => {
  const other = await platform.startApi();
  const visitor = new Visitor(other.origin);
  visitor.cookie = admin.cookie;
  const progress = visitor.follow(progressOf(await startTrial()));
  await next(progress);

  await other.app.close();

  expect(await nextChange(progress)).toBe('ended');
});
