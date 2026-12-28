import type { NestExpressApplication } from '@nestjs/platform-express';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { capabilityVersionSchema } from '../src/capabilities/capabilities.schema.js';
import { configVersionSchema } from '../src/configs/config.schema.js';
import { profileSchema } from '../src/profiles/profile.schema.js';
import { Database } from '../src/database/database.js';
import {
  newPassword,
  Platform,
  savedPair,
  usePasswordLink,
  versionsToRun,
  Visitor,
} from './platform.js';
import { freePort } from './services.js';

const anyText: unknown = expect.any(String);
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
      profileVersionId: null,
      profile: null,
      harness: { name: 'hermes', version: anyText },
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

test('only the selected config supplies a profile, and a capability change blocks new trials', async () => {
  const root = '/api/projects/' + project;
  const { configVersionId, taskVersionId } = await versionsToRun(engineer, project);
  const { harness, harnessBuildId, modelEntryId } = configVersionSchema.parse(
    (await engineer.call('GET', root + '/config-versions/' + configVersionId)).body,
  );
  const reason = 'Check version selection';
  const profile = profileSchema.parse(
    (
      await engineer.call('POST', root + '/profiles', {
        name: 'Shop assistant',
        harnessName: harness.name,
        starter: 'Focused business',
        reason,
      })
    ).body,
  );
  const selected = configVersionSchema.parse(
    (
      await engineer.call('POST', root + '/configs', {
        name: 'Refunds',
        harnessBuildId,
        modelEntryId,
        reason,
        settings: { profiles: { mode: 'named', profileVersionId: profile.versionId } },
      })
    ).body,
  );
  const revised = await engineer.call('POST', root + '/profiles/' + profile.id + '/versions', {
    instructions: 'Revised policy.',
    reason,
  });
  expect(revised.status).toBe(201);
  const choice = { taskVersionId, configVersionId: selected.versionId };
  const started = await engineer.call('POST', root + '/trials', choice);
  expect(started.status).toBe(202);
  const { id } = z.object({ id: z.string() }).parse(started.body);
  const evidence = await read(id, engineer);
  expect(evidence.body).toMatchObject({
    profileVersionId: profile.versionId,
    profile: { name: 'Shop assistant', versionId: profile.versionId, number: 1 },
    harness,
  });
  expect(evidence.body).not.toHaveProperty('grading.answer');
  expect(evidence.body).not.toHaveProperty('profile.instructions');
  const reviewer = new Visitor(await app.getUrl());
  await reviewer.signIn('reviewer@test.example', testPassword);
  expect((await read(id, reviewer)).status).toBe(403);

  const queued = await queue.count();
  const path = '/api/capability-entries/adapter/' + harness.name + '/versions';
  const [current] = capabilityVersionSchema.array().parse((await admin.call('GET', path)).body);
  if (!current) throw new Error('Missing adapter');
  const { entry, number } = current;
  const changed = await admin.call('POST', path, {
    baseNumber: number,
    reason,
    entry: {
      ...entry,
      settings: { ...entry.settings, skills: { ...entry.settings.skills, support: 'no' } },
    },
  });
  expect(changed.status, JSON.stringify(changed.body)).toBe(201);
  try {
    const refused = await engineer.call('POST', root + '/trials', choice);
    expect(refused.status).toBe(400);
    expect(z.object({ message: z.string() }).parse(refused.body).message).toMatch(
      /cannot load skills.*No profile/,
    );
    expect(await queue.count()).toBe(queued);
    expect((await read(id, engineer)).body).toEqual(evidence.body);
  } finally {
    await admin.call('POST', path, { baseNumber: number + 1, entry, reason });
  }
});

test('a caller cannot override the profile on a standalone trial', async () => {
  const versions = await versionsToRun(engineer, project);
  const queued = await queue.count();
  const override = await engineer.call('POST', '/api/projects/' + project + '/trials', {
    ...versions,
    profileVersionId: null,
  });
  expect(override.status).toBe(400);
  expect(await queue.count()).toBe(queued);
});

test('a standalone trial pins both chosen versions and rejects private snapshot ids', async () => {
  const root = '/api/projects/' + project;
  const { taskVersionId } = await versionsToRun(engineer, project);
  const pin = z.object({ name: z.string(), configId: z.guid(), versionId: z.guid() });
  const chosen = async (kind: string, name: string) => {
    const row = pin
      .array()
      .parse((await engineer.call('GET', root + '/' + kind + '-configs')).body)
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
    profileVersionId: null,
    index: 1,
  });
  const {
    config: { versionId: configVersionId },
  } = z.object({ config: z.object({ versionId: z.guid() }) }).parse(trial.body);
  expect((await post({ configVersionId })).status).toBe(404);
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
  expect(
    (
      await admin.call('POST', root + '/trials/' + (trial?.id ?? '') + '/cross-checks/estimate', {
        configVersionIds: [configVersionId],
      })
    ).status,
  ).toBe(400);
});
