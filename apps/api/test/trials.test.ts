import type { NestExpressApplication } from '@nestjs/platform-express';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { Database } from '../src/database/database.js';
import { newPassword, Platform, usePasswordLink, versionsToRun, Visitor } from './platform.js';
import { freePort } from './services.js';

const anyText: unknown = expect.any(String);
const anyId: unknown = expect.any(String);
let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;
let engineer: Visitor;
const testPassword = newPassword();
let project: string;
let redis: Redis;
/** The queue as the orchestrator sees it. */
let queue: Queue;

beforeAll(async () => {
  platform = await Platform.start({
    TEST_TASKS: '1',
    SECRETS_KEY: newPassword(),
    TEST_ACCOUNTS_PASSWORD: testPassword,
  });
  const started = await platform.startApi();
  ({ app } = started);
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  engineer = new Visitor(started.origin);
  await engineer.signIn('engineer@test.example', testPassword);
  const session = z
    .object({ projects: z.array(z.object({ id: z.string() })) })
    .parse((await engineer.call('GET', '/api/session')).body);
  project = session.projects[0]?.id ?? '';
  redis = new Redis(platform.settings().redisUrl);
  queue = new Queue('trials', { connection: redis });
});

afterAll(async () => {
  await queue.close();
  redis.disconnect();
  await app.close();
  await platform.stop();
});

async function start(taskName?: string, visitor = admin) {
  const versions = await versionsToRun(visitor, project, taskName);
  return visitor.call('POST', `/api/projects/${project}/trials`, versions);
}

async function startedId(taskName?: string): Promise<string> {
  const { status, body } = await start(taskName);
  expect(status).toBe(202);
  return z.object({ id: z.string() }).parse(body).id;
}

async function read(id: string, visitor = admin) {
  return visitor.call('GET', `/api/projects/${project}/trials/${id}`);
}

test('a started trial is queued, and names the exact versions it runs with', async () => {
  const versions = await versionsToRun(admin, project);

  const id = await startedId();

  const originalModel: unknown = expect.objectContaining({ family: 'deepseek' });
  expect(await read(id)).toMatchObject({
    status: 200,
    body: {
      id,
      modelEntryVersionId: anyText,
      adapterEntryId: anyText,
      pairEntryId: null,
      modelEntryVersion: originalModel,
      run: null,
      index: 1,
      state: 'queued',
      result: null,
      networkPolicy: null,
      allowedDomains: [],
      // The defaults of the Settings sheet.
      terms: {
        timeLimitMinutes: 10,
        processors: 2,
        memoryGb: 4,
        diskGb: 10,
        platformFaultRetries: 3,
      },
      profileVersionId: anyId,
      config: { versionId: versions.configVersionId, name: 'House config', number: 1 },
      task: { versionId: versions.taskVersionId, name: 'Order total', number: 1 },
      totals: { modelCalls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
      attempts: [],
      checkResults: [],
    },
  });
  expect(await queue.getWaiting()).toMatchObject([{ data: { trialId: id } }]);
});

test('a trial keeps the platform defaults it was started under', async () => {
  const other = await platform.startApi({
    env: {
      TRIAL_TIME_LIMIT_MINUTES: '0.5',
      TRIAL_PROCESSORS: '1',
      TRIAL_MEMORY_GB: '0.4',
      TRIAL_DISK_GB: '5',
      PLATFORM_FAULT_RETRIES: '0',
    },
  });
  const visitor = new Visitor(other.origin);
  visitor.cookie = admin.cookie;
  const { body } = await start('Overspend', visitor);
  await other.app.close();

  // Read from an API whose defaults are others.
  const { id } = z.object({ id: z.string() }).parse(body);
  expect((await read(id)).body).toMatchObject({
    terms: {
      timeLimitMinutes: 0.5,
      processors: 1,
      memoryGb: 0.4,
      diskGb: 5,
      platformFaultRetries: 0,
    },
  });
});

test('trials of the same versions started at once each get an index of their own', async () => {
  const ids = await Promise.all(Array.from({ length: 5 }, () => startedId('Wrong answer')));

  const answers = await Promise.all(ids.map((id) => read(id)));
  const indexes = answers.map(({ body }) => z.object({ index: z.number() }).parse(body).index);
  expect(indexes.sort()).toEqual([1, 2, 3, 4, 5]);
});

const limitedTask = 'Address probe, limited';
const internetTask = 'Address probe, internet';

test.each([
  { widest: '', refused: { [limitedTask]: 'Limited', [internetTask]: 'Internet' } },
  { widest: 'limited', refused: { [internetTask]: 'Internet' } },
  { widest: 'internet', refused: {} },
])('with the widest network policy "$widest" a wider task is refused', async (allowed) => {
  const names: Record<string, string> = { limited: 'Limited' };
  const other = await platform.startApi({ env: { WIDEST_NETWORK_POLICY: allowed.widest } });
  const visitor = new Visitor(other.origin);
  visitor.cookie = admin.cookie;
  const refused: Record<string, string | undefined> = allowed.refused;
  const queued = await queue.count();

  for (const task of [limitedTask, internetTask]) {
    const policy = refused[task];
    const answer = await start(task, visitor);
    if (policy === undefined) {
      expect(answer.status, task).toBe(202);
    } else {
      const widest = names[allowed.widest] ?? 'No internet';
      expect(answer, task).toMatchObject({
        status: 409,
        body: {
          message: `The trial was not started: the task needs the network policy ${policy}, and the widest this platform allows is ${widest}.`,
        },
      });
    }
  }
  expect((await queue.count()) - queued).toBe(2 - Object.keys(refused).length);
  await other.app.close();
});

test('only versions of the project can be started', async () => {
  const versions = await versionsToRun(admin, project);
  const nothing = '00000000-0000-7000-8000-000000000000';
  const post = async (body: object) =>
    (await admin.call('POST', `/api/projects/${project}/trials`, body)).status;

  expect(await post({ ...versions, configVersionId: nothing })).toBe(404);
  expect(await post({ ...versions, taskVersionId: nothing })).toBe(404);
  expect(await post({ configVersionId: versions.configVersionId })).toBe(400);
  expect((await read(nothing)).status).toBe(404);
  expect((await read('not-an-id')).status).toBe(404);
});

test('without Redis the start is refused with the reason, and leaves no trial behind', async () => {
  const redisUrl = `redis://127.0.0.1:${String(await freePort())}`;
  const other = await platform.startApi({ env: { REDIS_URL: redisUrl } });
  const visitor = new Visitor(other.origin);
  visitor.cookie = admin.cookie;

  expect(await start('Long wait', visitor)).toMatchObject({
    status: 503,
    body: { notReachable: 'redis' },
  });

  // The next one is still the first.
  expect((await read(await startedId('Long wait'))).body).toMatchObject({ index: 1 });
  await other.app.close();
});

test('a saved version is never changed or removed, not even in the database', async () => {
  // No route changes a version, so this goes past the API: see Test seams in docs/agents/workflow.md.
  const versions = await versionsToRun(admin, project);
  const database = new Database(platform.settings());
  const config = { where: { id: versions.configVersionId } };
  const task = { where: { id: versions.taskVersionId } };

  const refusal = /never changed or deleted/;
  await expect(database.configVersion.update({ ...config, data: { note: 'x' } })).rejects.toThrow(
    refusal,
  );
  await expect(database.taskVersion.update({ ...task, data: { note: 'x' } })).rejects.toThrow(
    refusal,
  );
  await expect(
    database.experimentLimitsVersion.updateMany({ data: { tokensPerTrial: 1 } }),
  ).rejects.toThrow(refusal);
  await expect(database.experimentLimitsVersion.deleteMany()).rejects.toThrow(refusal);
  const change = { data: { note: 'Changed' } };
  await expect(database.behaviourProfileVersion.updateMany(change)).rejects.toThrow(refusal);
  await expect(database.behaviourProfileVersion.deleteMany()).rejects.toThrow(refusal);
  await expect(database.skillVersion.updateMany(change)).rejects.toThrow(refusal);
  await expect(database.skillVersion.deleteMany()).rejects.toThrow(refusal);
  await expect(database.seedMemoryVersion.updateMany(change)).rejects.toThrow(refusal);
  await expect(database.seedMemoryVersion.deleteMany()).rejects.toThrow(refusal);
  await expect(database.harnessBuild.updateMany(change)).rejects.toThrow(refusal);
  await expect(database.harnessBuild.deleteMany()).rejects.toThrow(refusal);
  await expect(database.modelEntryVersion.updateMany(change)).rejects.toThrow(refusal);
  await expect(database.modelEntryVersion.deleteMany()).rejects.toThrow(refusal);
  await expect(database.taskSetVersion.updateMany(change)).rejects.toThrow(refusal);
  await expect(database.taskSetVersion.deleteMany()).rejects.toThrow(refusal);
  await expect(database.configVersion.deleteMany()).rejects.toThrow(refusal);
  await expect(database.taskVersion.deleteMany()).rejects.toThrow(refusal);
  await database.$disconnect();
});

test('a proxy change while a trial runs requires confirmation, and only an admin can confirm', async () => {
  const id = await startedId();
  // Stand in for the existing orchestrator state transition, as in the retry test above.
  const database = new Database(platform.settings());
  await database.trial.update({ where: { id }, data: { state: 'running' } });
  await database.$disconnect();
  const address = 'http://127.0.0.1:1/v1';
  const key = newPassword();
  const path = '/api/proxy-link';
  expect((await engineer.call('PUT', path, { address, key, confirmed: true })).status).toBe(403);
  expect((await admin.call('PUT', path, { address, key })).status).toBe(409);
  expect((await admin.call('GET', path)).body).toMatchObject({ source: 'env' });
  expect((await admin.call('PUT', path, { address, key, confirmed: true })).status).toBe(200);
  expect((await admin.call('GET', path)).body).toMatchObject({ source: 'saved', keySet: true });
});
