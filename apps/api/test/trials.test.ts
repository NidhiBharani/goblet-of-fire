import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { capabilityVersionSchema } from '../src/capabilities/capabilities.schema.js';
import { harnessConfigVersionSchema } from '../src/configs/config.schema.js';
import { trialSchema } from '../src/trials/trial.schema.js';
import { Database } from '../src/database/database.js';
import {
  newPassword,
  runConfigName,
  savedPair,
  versionsToRun,
  Visitor,
  type StartedApi,
  startApi,
} from './platform.js';
import { freePort } from './services.js';

const anyText: unknown = expect.any(String);
let api: StartedApi;
let admin: Visitor;
let engineer: Visitor;
let project: string;
let redis: Redis;
/** The queue as the orchestrator sees it. */
let queue: Queue;

beforeAll(async () => {
  api = await startApi({
    TEST_TASKS: '1',
    SECRETS_KEY: newPassword(),
    TEST_ACCOUNTS_PASSWORD: newPassword(),
  });
  ({ admin, projectId: project } = api);
  engineer = await api.signIn('engineer');
  redis = new Redis(api.platform.settings().redisUrl);
  queue = new Queue('trials', { connection: redis });
});

afterAll(async () => {
  await queue.close();
  redis.disconnect();
  await api.stop();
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
  const { taskVersionId, ...pair } = await versionsToRun(admin, project);

  const id = await startedId();

  const originalModel: unknown = expect.objectContaining({ family: 'gpt-6' });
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
      harness: { name: 'hermes', version: anyText },
      config: { ...pair, name: runConfigName('House config'), number: 1 },
      task: { versionId: taskVersionId, name: 'Order total', number: 1 },
      totals: { modelCalls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
      attempts: [],
      checkResults: [],
    },
  });
  expect(await queue.getWaiting()).toMatchObject([{ data: { trialId: id } }]);
});

test('a trial keeps the platform defaults it was started under', async () => {
  const other = await api.platform.startApi({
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
  const other = await api.platform.startApi({ env: { WIDEST_NETWORK_POLICY: allowed.widest } });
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

  expect(await post({ ...versions, modelConfigVersionId: nothing })).toBe(400);
  expect(await post({ ...versions, taskVersionId: nothing })).toBe(404);
  expect(await post({ taskVersionId: versions.taskVersionId })).toBe(400);
  expect((await read(nothing)).status).toBe(404);
  expect((await read('not-an-id')).status).toBe(404);
});

test('without Redis the start is refused with the reason, and leaves no trial behind', async () => {
  const redisUrl = `redis://127.0.0.1:${String(await freePort())}`;
  const other = await api.platform.startApi({ env: { REDIS_URL: redisUrl } });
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
  const { config, task } = trialSchema.parse((await read(await startedId())).body);
  const database = new Database(api.platform.settings());

  const refusal = /never changed or deleted/;
  await expect(
    database.configVersion.update({ where: { id: config.versionId }, data: { note: 'x' } }),
  ).rejects.toThrow(refusal);
  await expect(
    database.taskVersion.update({ where: { id: task.versionId }, data: { note: 'x' } }),
  ).rejects.toThrow(refusal);
  await expect(
    database.experimentLimitsVersion.updateMany({ data: { tokensPerTrial: 1 } }),
  ).rejects.toThrow(refusal);
  await expect(database.experimentLimitsVersion.deleteMany()).rejects.toThrow(refusal);
  const change = { data: { note: 'Changed' } };
  await expect(database.modelConfigVersion.updateMany(change)).rejects.toThrow(refusal);
  await expect(database.modelConfigVersion.deleteMany()).rejects.toThrow(refusal);
  await expect(database.harnessConfigVersion.updateMany(change)).rejects.toThrow(refusal);
  await expect(database.harnessConfigVersion.deleteMany()).rejects.toThrow(refusal);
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
  const database = new Database(api.platform.settings());
  await database.trial.update({ where: { id }, data: { state: 'running' } });
  await database.$disconnect();
  const address = 'http://127.0.0.1:1/v1';
  const key = newPassword();
  const path = '/api/proxy-link';
  await engineer.ok(403, 'PUT', path, { address, key, confirmed: true });
  await admin.ok(409, 'PUT', path, { address, key });
  expect((await admin.call('GET', path)).body).toMatchObject({ source: 'env' });
  await admin.ok(200, 'PUT', path, { address, key, confirmed: true });
  expect((await admin.call('GET', path)).body).toMatchObject({ source: 'saved', keySet: true });
});

test('a trial keeps the harness version it started with, and a capability change blocks new trials', async () => {
  const root = '/api/projects/' + project;
  const { taskVersionId, ...pair } = await versionsToRun(engineer, project, 'Order total', [
    'House model',
    'Focused business',
  ]);
  const saved = harnessConfigVersionSchema.parse(
    await engineer.read('GET', root + '/harness-config-versions/' + pair.harnessConfigVersionId),
  );
  const { harness, harnessBuildId, settings, configId, versionId, number: first } = saved;
  const reason = 'Check version selection';
  await engineer.ok(201, 'POST', root + '/harness-configs/' + configId + '/versions', {
    harnessBuildId,
    baseVersionId: versionId,
    settings: { ...settings, instructions: 'Revised policy.' },
    reason,
  });
  const choice = { taskVersionId, ...pair };
  const started = await engineer.ok(202, 'POST', root + '/trials', choice);
  const { id } = z.object({ id: z.string() }).parse(started);
  const evidence = await read(id, engineer);
  expect(evidence.body).toMatchObject({
    config: { ...pair, harnessConfigName: 'Focused business', harnessConfigNumber: first },
    harnessSettings: { instructions: settings.instructions },
    harness,
  });
  expect(evidence.body).not.toHaveProperty('grading.answer');
  const reviewer = await api.signIn('reviewer');
  expect((await read(id, reviewer)).status).toBe(403);

  const queued = await queue.count();
  const path = '/api/capability-entries/adapter/' + harness.name + '/versions';
  const [current] = capabilityVersionSchema.array().parse(await admin.read('GET', path));
  if (!current) throw new Error('Missing adapter');
  const { entry, number } = current;
  await admin.ok(201, 'POST', path, {
    baseNumber: number,
    reason,
    entry: {
      ...entry,
      settings: { ...entry.settings, skills: { ...entry.settings.skills, support: 'no' } },
    },
  });
  try {
    const refused = await engineer.ok(400, 'POST', root + '/trials', choice);
    expect(z.object({ message: z.string() }).parse(refused).message).toMatch(/cannot load skills/);
    expect(await queue.count()).toBe(queued);
    expect((await read(id, engineer)).body).toEqual(evidence.body);
  } finally {
    await admin.call('POST', path, { baseNumber: number + 1, entry, reason });
  }
});

test('a standalone trial pins both chosen versions and rejects private snapshot ids', async () => {
  const root = '/api/projects/' + project;
  const { taskVersionId } = await versionsToRun(engineer, project);
  const pin = z.object({ name: z.string(), configId: z.guid(), versionId: z.guid() });
  const chosen = async (kind: string, name: string) => {
    const row = pin
      .array()
      .parse(await engineer.read('GET', root + '/' + kind + '-configs'))
      .find((v) => v.name === name);
    if (!row) throw new Error('Missing ' + name);
    return row;
  };
  const model = await chosen('model', 'House model'),
    harness = await chosen('harness', 'File analysis');
  const pair = { modelConfigVersionId: model.versionId, harnessConfigVersionId: harness.versionId };
  const post = (body: object) =>
    engineer.call('POST', root + '/trials', { taskVersionId, ...body });
  const first = await post(pair);
  expect(first.status).toBe(202);
  const trial = await read(z.object({ id: z.guid() }).parse(first.body).id);
  expect(trial.body).toMatchObject({
    config: {
      ...pair,
      modelConfigId: model.configId,
      harnessConfigId: harness.configId,
      modelConfigName: 'House model',
      modelConfigNumber: 1,
      harnessConfigName: 'File analysis',
      harnessConfigNumber: 1,
    },
    harnessSettings: {
      memoryMode: 'on_from_seed',
      instructions: expectText('Analyse the supplied files'),
      skillVersionIds: [anyText],
      seedMemoryVersionId: anyText,
    },
    index: 1,
  });
  const {
    config: { versionId: configVersionId },
  } = z.object({ config: z.object({ versionId: z.guid() }) }).parse(trial.body);
  expect((await post({ configVersionId })).status).toBe(400);
  expect((await post({ ...pair, configVersionId })).status).toBe(400);
  expect((await post({ ...pair, overrides: { instructions: 'Private' } })).status).toBe(400);
  const next = await post(pair);
  expect((await read(z.object({ id: z.guid() }).parse(next.body).id)).body).toMatchObject({
    index: 2,
  });
});
function expectText(value: string): unknown {
  return expect.stringContaining(value);
}

test('a pilot estimate is bound to a saved pair, never an execution snapshot', async () => {
  const root = '/api/projects/' + project;
  const { taskVersionId } = await versionsToRun(admin, project);
  const pair = await savedPair(admin, root);
  const path = root + '/task-versions/' + taskVersionId;
  const post = (suffix: string, body: object) => admin.call('POST', path + suffix, body);
  const cost = await post('/pilot-trials/estimate', pair);
  expect(cost.status).toBe(201);
  const { estimateId } = z.object({ estimateId: z.string() }).parse(cost.body);
  expect(
    (
      await post('/pilot-trials', {
        ...(await savedPair(admin, root, 'House model', 'Coding')),
        estimateId,
      })
    ).status,
  ).toBe(409);
  const started = await post('/pilot-trials', { ...pair, estimateId });
  const [trial] = z.object({ id: z.guid() }).array().parse(started.body);
  const evidence = (await read(trial?.id ?? '')).body;
  expect(evidence).toMatchObject({ pilot: true, config: pair });
  const configVersionId = z.object({ config: z.object({ versionId: z.guid() }) }).parse(evidence)
    .config.versionId;
  for (const suffix of ['/pilot-trials/estimate', '/validation/memory-required/estimate']) {
    expect((await post(suffix, { configVersionId })).status).toBe(400);
    expect((await post(suffix, { ...pair, configVersionId })).status).toBe(400);
  }
  expect((await post('/validation/memory-required/estimate', pair)).status).toBe(409);
  await admin.ok(400, 'POST', root + '/trials/' + (trial?.id ?? '') + '/cross-checks/estimate', {
    configVersionIds: [configVersionId],
  });
});

test('without Redis a group of pilots leaves none behind, and its estimate starts it again', async () => {
  const root = '/api/projects/' + project;
  const { taskVersionId } = await versionsToRun(admin, project, 'Long wait');
  const pilots = root + '/task-versions/' + taskVersionId + '/pilot-trials';
  const choice = { ...(await savedPair(admin, root, 'House model', 'Coding')), count: 2 };
  const { estimateId } = z
    .object({ estimateId: z.string() })
    .parse(await admin.read('POST', pilots + '/estimate', choice));
  const redisUrl = `redis://127.0.0.1:${String(await freePort())}`;
  const other = await api.platform.startApi({ env: { REDIS_URL: redisUrl } });
  const visitor = new Visitor(other.origin);
  visitor.cookie = admin.cookie;

  expect(await visitor.call('POST', pilots, { ...choice, estimateId })).toMatchObject({
    status: 503,
    body: { notReachable: 'redis' },
  });
  await other.app.close();

  const started = z
    .array(z.object({ id: z.guid() }))
    .parse(await admin.read('POST', pilots, { ...choice, estimateId }));
  const answers = await Promise.all(started.map(({ id }) => read(id)));
  // The first two of this pair and task.
  expect(answers.map(({ body }) => body)).toMatchObject([
    { index: 1, state: 'queued' },
    { index: 2, state: 'queued' },
  ]);
});
