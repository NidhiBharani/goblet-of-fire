import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { configVersionSchema } from '../src/configs/config.schema.js';
import { dashboardSchema } from '../src/reports/dashboard.schema.js';
import { projectBudgetSchema } from '../src/experiments/options.schema.js';
import { taskListSchema } from '../src/tasks/task.schema.js';
import { scriptHarness } from './platform.js';
import { readFileSync, cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { readExperiment } from './experiment-drafts.js';
import { newPassword, Platform, runPrisma, usePasswordLink, Visitor } from './platform.js';

/** The last migration of milestone 1. */
const LAST = '20261227000000_awaiting_diagnosis';

// As the database of milestone 1 held them: test/data/milestone-1.sql.
const sampleProject = {
  id: '01a2b457-dc1c-74cb-a737-8173c0698069',
  taskVersionId: '01a2b457-dc31-77af-8511-c37b040c9882',
};
const otherProject = {
  id: '01a2b457-dc42-71a3-928a-6a6ab528a39a',
  taskVersionId: '01a2b457-dc4c-7587-85ed-b73c5111f0e2',
};

const anyId: unknown = expect.any(String);

const keys = {
  LOW_RATE_KEY_HASH: 'gof_' + randomBytes(32).toString('hex'),
  ARCHIVED_KEY_HASH: 'gof_' + randomBytes(32).toString('hex'),
  ACTIVE_KEY_HASH: 'gof_' + randomBytes(32).toString('hex'),
  REVOKED_KEY_HASH: 'gof_' + randomBytes(32).toString('hex'),
  UNPUBLISHED_KEY_HASH: 'gof_' + randomBytes(32).toString('hex'),
};
let origin: string;
let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;

beforeAll(async () => {
  platform = await Platform.start({}, (url) => {
    prepare(url, LAST, 'milestone-1.sql');
    prepare(url, '20261227400000_runs', 'milestone-2.sql');
    prepare(
      url,
      '20261228110200_deleted_spend',
      'task-ownership.sql',
      'milestone-8-live.sql',
      'legacy-plans.sql',
      'retirement.sql',
    );
    // Retry each conversion before deploying later migrations.
    for (const migration of [
      '20261229010000_task_ownership',
      '20261229020000_harness_profiles',
      '20261229030000_deployments',
      '20261229130000_deployment_history',
      '20261229170000_retire_agents',
    ]) {
      prepare(url, migration);
      runPrisma(
        url,
        'db',
        'execute',
        '--file',
        resolve(import.meta.dirname, '../prisma/migrations', migration, 'migration.sql'),
      );
    }
  });
  const started = await platform.startApi();
  ({ app, origin } = started);
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

/** Install only the migrations available at each step and load its saved state. */
function prepare(databaseUrl: string, last: string, ...files: string[]): void {
  const prisma = resolve(import.meta.dirname, '../prisma');
  const folder = mkdtempSync(join(tmpdir(), 'goblet-milestone-1-'));
  try {
    cpSync(join(prisma, 'migrations'), join(folder, 'migrations'), {
      recursive: true,
      filter: (path) => !/^\d+_/.test(basename(path)) || basename(path) <= last,
    });
    const config = join(folder, 'prisma.config.mjs');
    const content = {
      schema: join(prisma, 'schema.prisma'),
      migrations: { path: join(folder, 'migrations') },
      datasource: { url: databaseUrl },
    };
    writeFileSync(config, `export default ${JSON.stringify(content)};`);
    runPrisma(databaseUrl, 'migrate', 'deploy', '--config', config);
    // The dump anonymized the installed harness. Restore that release's identity so setup
    // can match its shipped capability entry and kit without altering the saved config.
    for (const file of files) {
      const data = join(folder, file);
      let sql = readFileSync(resolve(import.meta.dirname, 'data', file), 'utf8');
      for (const [placeholder, key] of Object.entries(keys))
        sql = sql.replaceAll(placeholder, createHash('sha256').update(key).digest('hex'));
      writeFileSync(data, sql.replaceAll('a-harness', scriptHarness().manifest.name));
      runPrisma(databaseUrl, 'db', 'execute', '--file', data);
    }
  } finally {
    rmSync(folder, { recursive: true });
  }
}

const project = '/api/projects/' + sampleProject.id;
const deployed = z.array(
  z.looseObject({ id: z.guid(), legacyAgentId: z.guid(), slug: z.string(), channel: z.string() }),
);
async function deployments() {
  const result = await admin.call('GET', project + '/deployments');
  expect(result.status).toBe(200);
  return deployed.parse(result.body);
}

test('custom roles retain their scope without granting publishing or key management', async () => {
  const { body } = await admin.call('GET', '/api/roles');
  const roles = z
    .array(z.object({ name: z.string(), grants: z.record(z.string(), z.string()) }))
    .parse(body);
  expect(roles.find((role) => role.name === 'Observer')?.grants).toEqual({
    'project.view': 'yes',
    'deployment.view': 'yes',
    'item.archive': 'own',
  });
  expect(roles.find((role) => role.name === 'Former editor')?.grants).toEqual({
    'project.view': 'yes',
    'config.view': 'yes',
  });
});

test('retired routes cannot change active or unpublished integrations', async () => {
  for (const { id } of [sampleProject, otherProject]) {
    const root = '/api/projects/' + id;
    const [config] = z
      .array(z.object({ versionId: z.guid() }))
      .parse((await admin.call('GET', root + '/configs')).body);
    if (!config) throw new Error('Missing config');
    const before = await admin.call('GET', root + '/deployments');
    const deployment = deployed
      .parse(before.body)
      .find((d) => d.channel === 'api' && d.slug === 'file-analyst');
    if (!deployment) throw new Error('Missing API deployment');
    const path = root + '/agents/' + deployment.legacyAgentId;
    const item = root + '/items/agent/' + deployment.legacyAgentId;
    expect((await admin.call('PUT', path, { name: 'Replaced', profileId: null })).status).toBe(404);
    expect((await admin.call('POST', path + '/copy', { projectId: id })).status).toBe(404);
    expect(
      (
        await admin.call('POST', path + '/live-config', {
          configVersionId: config.versionId,
          confirmed: true,
        })
      ).status,
    ).toBe(404);
    expect(
      (await admin.call('PUT', path + '/api-limits', { callsPerMinute: 50, dailySpendUsd: 20 }))
        .status,
    ).toBe(404);
    expect((await admin.call('POST', item + '/archive')).status).toBe(404);
    expect((await admin.call('DELETE', item)).status).toBe(404);
    expect(await admin.call('GET', root + '/deployments')).toEqual(before);
    expect((await admin.call('GET', path)).body).toEqual({
      id: deployment.legacyAgentId,
      name: 'File analyst',
    });
    const foreign = id === sampleProject.id ? otherProject.id : sampleProject.id;
    expect(
      (await admin.call('GET', '/api/projects/' + foreign + '/agents/' + deployment.legacyAgentId))
        .status,
    ).toBe(404);
  }
  expect((await admin.call('GET', project + '/agents')).body).toContainEqual({
    id: '00000000-0000-7000-8000-000000000094',
    name: 'Retired analyst',
  });
});

test('an unpublished integration protects its historical profile from cleanup', async () => {
  const root = '/api/projects/' + otherProject.id + '/items';
  const id = '00000000-0000-7000-8000-000000000153';
  const unused = await admin.call('GET', root + '?show=unused');
  expect(unused.status).toBe(200);
  expect(unused.body).not.toContainEqual(expect.objectContaining({ id }));
  expect(unused.body).not.toContainEqual(expect.objectContaining({ kind: 'agent' }));
  expect(await admin.call('DELETE', root + '/profile/' + id)).toMatchObject({
    status: 409,
    body: { dependents: [{ name: 'File analyst', openAt: null }] },
  });
});

test('upgrading twice keeps each publication on both channels in order and leaves inactive targets off', async () => {
  const rows = await deployments();
  const history = [
    { configVersionId: '00000000-0000-7000-8000-000000000093' },
    { configVersionId: '00000000-0000-7000-8000-000000000002' },
  ].map((v) => ({
    ...v,
    changedById: '01a2b457-dbed-70ef-a79e-3ff90bc78c11',
    createdAt: '2026-12-18T12:00:00.000Z',
  }));
  const active = rows.filter((d) => d.slug === 'file-analyst');
  expect(active.map((d) => d.channel).sort()).toEqual(['api', 'chat']);
  expect(new Set(active.map((d) => d.id)).size).toBe(2);
  for (const d of active) {
    expect(d).toMatchObject({
      enabled: true,
      configVersionId: history[0]?.configVersionId,
      changes: history,
    });
  }
  const [first] = active;
  if (!first) throw new Error('Missing deployment');
  const oldPath = project + '/agents/' + first.legacyAgentId + '/live-config';
  const emails = await admin.call('GET', '/api/emails');
  expect(emails.status).toBe(200);
  expect(emails.body).not.toContainEqual(expect.objectContaining({ kind: 'live_config_change' }));
  expect((await admin.call('GET', oldPath)).status).toBe(404);
  for (const d of active)
    expect(d).toMatchObject({
      profileVersionId: '00000000-0000-7000-8000-000000000091',
      changes: [{ profileVersionId: '00000000-0000-7000-8000-000000000091' }, history[1]],
    });
  expect(rows).toContainEqual(
    expect.objectContaining({ slug: 'retired-analyst', channel: 'chat', enabled: false }),
  );
  const other = await admin.call('GET', '/api/projects/' + otherProject.id + '/deployments');
  expect(other.body).toContainEqual(
    expect.objectContaining({
      slug: 'file-analyst',
      channel: 'api',
      enabled: false,
      configVersionId: null,
      changes: [],
    }),
  );
});

test('upgrading retains key scope, revocation and access to the original session at its old address', async () => {
  const api = (await deployments()).find((d) => d.slug === 'file-analyst' && d.channel === 'api');
  if (!api) throw new Error('Missing API deployment');
  const saved = await admin.call('GET', project + '/deployments/' + api.id + '/api-keys');
  expect(saved.body).toHaveLength(2);
  expect(saved.body).toContainEqual(
    expect.objectContaining({
      deploymentId: api.id,
      id: '00000000-0000-7000-8000-000000000095',
      details: true,
      revokedAt: null,
    }),
  );
  expect(saved.body).toContainEqual(
    expect.objectContaining({
      deploymentId: api.id,
      id: '00000000-0000-7000-8000-000000000096',
      details: false,
      revokedAt: '2026-12-20T08:00:00.000Z',
    }),
  );
  const legacy = origin + '/api/v1/agents/file-analyst';
  const current = origin + '/api/v1/deployments/' + api.id;
  const file = (address: string, key: string) =>
    fetch(address + '/sessions/existing/files/amount.txt', {
      headers: { authorization: 'Bearer ' + key },
    });
  for (const address of [legacy, current]) {
    expect(await (await file(address, keys.ACTIVE_KEY_HASH)).text()).toBe('USD');
    expect((await file(address, keys.REVOKED_KEY_HASH)).status).toBe(401);
  }
  expect((await file(legacy, keys.UNPUBLISHED_KEY_HASH)).status).toBe(404);
  expect((await file(current, keys.UNPUBLISHED_KEY_HASH)).status).toBe(401);
  const ask = async (key: string, body: object = {}) => {
    const result = await fetch(legacy + '/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ message: 'Currency?', ...body }),
    });
    const answer: unknown = await result.json();
    return { status: result.status, body: answer };
  };
  expect(await ask(keys.ACTIVE_KEY_HASH, { config: 'house-config@1' })).toMatchObject({
    status: 422,
    body: { error: { code: 'config_override' } },
  });
  expect(await ask(keys.UNPUBLISHED_KEY_HASH)).toMatchObject({
    status: 409,
    body: { error: { code: 'deployment_disabled' } },
  });
  expect(await ask(keys.ACTIVE_KEY_HASH)).toMatchObject({
    status: 429,
    body: { error: { code: 'daily_spend_reached' } },
  });
});

test('a migrated Chat deployment keeps its shared daily cap even on replay', async () => {
  const chat = (await deployments()).find((d) => d.slug === 'file-analyst' && d.channel === 'chat');
  if (!chat) throw new Error('Missing Chat deployment');
  const conversation = '00000000-0000-7000-8000-000000000098';
  const original = await admin.call('GET', project + '/chats/' + conversation);
  const replay = await admin.call('POST', project + '/chats', {
    deploymentId: chat.id,
    replayOf: conversation,
  });
  expect(replay).toMatchObject({ status: 429, body: { code: 'daily_spend_reached' } });
  expect(await admin.call('GET', project + '/chats/' + conversation)).toEqual(original);
});

test('a replay admitted yesterday counts towards today’s shared spend when its model call runs today', async () => {
  const rows = (await deployments()).filter((d) => d.slug === 'file-analyst');
  const chat = rows.find((d) => d.channel === 'chat');
  if (!chat) throw new Error('Missing Chat deployment');
  const old = await admin.call('GET', project + '/chats/00000000-0000-7000-8000-000000000098');
  expect(old.body).toMatchObject({
    deploymentId: chat.id,
    configVersionId: '00000000-0000-7000-8000-000000000093',
    sessions: [{ replies: [{ text: 'Currency?', reply: 'USD' }] }],
  });
  const limits = { dailySpendUsd: 0.75 };
  for (const d of rows)
    expect(d).toMatchObject({
      legacyAgentId: chat.legacyAgentId,
      callsPerMinute: 11,
      sharedAllowance: limits,
    });
  const dashboard = dashboardSchema.parse((await admin.call('GET', project + '/dashboard')).body);
  expect(dashboard.liveUsage).toMatchObject({
    value: 3,
    chats: 1,
    deployments: 3,
    callsByDay: [0, 0, 0, 0, 0, 1, 2],
  });
  for (const row of rows) {
    const usage = dashboard.deployments.find((d) => d.id === row.id);
    expect(usage).toMatchObject({
      channel: row.channel,
      calls: 1,
      spentTodayUsd: row.channel === 'chat' ? 0.25 : 0.5,
      unknownReplies: 0,
      sharedAllowance: { ...limits, spentTodayUsd: 0.75, unknownReplies: 0 },
    });
  }
  const budget = await admin.call('GET', project + '/budget');
  const { byPurpose } = projectBudgetSchema.parse(budget.body);
  expect(byPurpose).toContainEqual({ purpose: 'chat', spentUsd: 0.25, unknownPriceCalls: 0 });
  expect(byPurpose).toContainEqual({ purpose: 'api_call', spentUsd: 0.5, unknownPriceCalls: 1 });
});

test.each([
  ['the sample project', sampleProject],
  ['another project', otherProject],
])(
  'the task that %s already had gets an agent and tags, and stays as it was',
  async (_, { id, taskVersionId }) => {
    const read = async (path: string) =>
      (await admin.call('GET', `/api/projects/${id}/${path}`)).body;
    const agent = { id: anyId, name: 'File analyst' };
    const task = {
      versionId: taskVersionId,
      name: 'Order total',
      number: 1,
      agent,
      tags: { focus: 'File analysis', measures: 'control' },
      networkPolicy: 'no_internet',
    };

    expect(await read('agents')).toContainEqual(expect.objectContaining(agent));
    expect(await read('task-sets/' + id + '/versions')).toContainEqual(
      expect.objectContaining({ number: 1, taskVersionIds: [taskVersionId] }),
    );
    expect(await read('tasks')).toContainEqual(
      expect.objectContaining({
        ...task,
        checkTypes: ['final_answer_matches'],
        allowedDomains: [],
      }),
    );
    expect(await read(`task-versions/${taskVersionId}`)).toMatchObject({
      ...task,
      note: 'Made by setup',
      contentHash: '9e526c6077441f9a6c1e26ced16b9357f488613a25316c79b0e1c66b2facf579',
      question:
        'orders.csv lists the orders of one day. Reply with the total of its amount column.',
      startingFiles: [{ path: 'orders.csv', content: 'order,amount\n2201,12\n2202,9\n2203,21\n' }],
      checks: [
        {
          name: 'Total stated',
          type: 'final_answer_matches',
          path: null,
          expected: String.raw`\b42\b`,
        },
      ],
      allowedDomains: [],
    });
  },
);
test('historical profile mappings stay readable until an Engineer chooses one for a new version', async () => {
  const configVersionId = '00000000-0000-7000-8000-000000000093';
  const original = project + '/config-versions/' + configVersionId;
  const before = await admin.call('GET', original);
  const { configId, harnessBuildId, modelEntryId, settings } = configVersionSchema.parse(
    before.body,
  );
  const pinned = '00000000-0000-7000-8000-000000000091';
  expect(settings.profiles).toMatchObject({
    mode: 'each_agents_own',
    versions: [
      { profileVersionId: pinned },
      { profileVersionId: '00000000-0000-7000-8000-000000000092' },
    ],
  });
  const trial = await admin.call('POST', project + '/trials', {
    configVersionId,
    taskVersionId: sampleProject.taskVersionId,
  });
  expect(trial.status).toBe(400);
  expect(z.object({ message: z.string() }).parse(trial.body).message).toMatch(
    /one profile version or No profile/i,
  );
  const save = (profiles: unknown) =>
    admin.call('POST', project + '/configs/' + configId + '/versions', {
      configVersionId,
      harnessBuildId,
      modelEntryId,
      settings: { ...settings, profiles },
      reason: 'Use the original instructions',
    });
  expect((await save(settings.profiles)).status).toBe(400);
  const named = { mode: 'named', profileVersionId: pinned };
  expect(await save(named)).toMatchObject({ status: 201, body: { settings: { profiles: named } } });
  expect(await admin.call('GET', original)).toEqual(before);
});

test('a config from before profiles has the same hash and starts without a locked profile', async () => {
  const path = '/api/projects/' + sampleProject.id;
  const configVersionId = '01a2b457-dc28-736c-b3ce-d30c7acc33bb';
  const before = await admin.call('GET', path + '/config-versions/' + configVersionId);
  expect(before.body).toMatchObject({
    contentHash: '6d0198621794190f56887a3584b27be4ee81d236ba4bc8d096b60a5f9bbe8ff9',
    settings: {
      memoryMode: 'off',
      skills: 'own_and_profile',
      tools: null,
      profiles: { mode: 'none' },
    },
  });
  expect(
    (
      await admin.call('POST', path + '/trials', {
        configVersionId,
        taskVersionId: sampleProject.taskVersionId,
      })
    ).status,
  ).toBeLessThan(300);
  expect(await admin.call('GET', path + '/config-versions/' + configVersionId)).toEqual(before);
});

test('an earlier run still opens and a saved plan starts with the same config versions', async () => {
  const path = '/api/projects/' + sampleProject.id + '/experiments/';
  const draft = path + '00000000-0000-7000-8000-000000000003';
  const running = path + '00000000-0000-7000-8000-000000000004';
  const baselineId = '01a2b457-dc28-736c-b3ce-d30c7acc33bb';
  const compared = '00000000-0000-7000-8000-000000000002';
  const plan = { baselineId, compared: [{ configVersionId: compared }] };
  expect((await admin.call('GET', running)).body).toMatchObject({
    state: 'running',
    plan,
    lock: { trials: { waiting: 2 } },
  });
  expect((await admin.call('GET', running + '/trials')).body).toMatchObject([
    { configVersionId: baselineId, profileVersionId: null },
    { configVersionId: compared, profileVersionId: null },
  ]);
  expect((await admin.call('GET', draft)).body).toMatchObject({
    state: 'draft',
    plan,
    review: { comparisons: [{ finding: 'matches' }] },
  });
  // It is from before spending caps, and needs one to start.
  const saved = await readExperiment(admin, draft);
  expect(saved.plan).not.toHaveProperty('agentIds');
  expect(saved.plan.taskSetVersionId).toEqual(anyId);
  expect((await readExperiment(admin, running)).plan.agentIds).toHaveLength(1);
  const execution = { ...saved.plan.execution, spendingCap: { unit: 'tokens', amount: 1_000_000 } };
  const body = { name: saved.name, plan: { ...saved.plan, execution } };
  expect((await admin.call('PUT', draft, body)).status).toBe(200);
  expect((await admin.call('POST', draft + '/start')).body).toMatchObject({
    state: 'running',
    plan,
    lock: { trials: { waiting: 2 } },
  });
});

test('a run from before profiles keeps No profile on its task after the upgrade', async () => {
  const history = await admin.call(
    'GET',
    project + '/runs?config-version=01a2b457-dc28-736c-b3ce-d30c7acc33bb',
  );
  const first = z
    .object({ runs: z.array(z.looseObject({ number: z.number() })) })
    .parse(history.body)
    .runs.find((r) => r.number === 1);
  expect(first).toMatchObject({
    taskVersions: [{ versionId: sampleProject.taskVersionId, profile: null }],
  });
});

test('earlier trials still have their check evidence', async () => {
  const base = '/api/projects/' + sampleProject.id;
  expect(
    await admin.call('GET', base + '/trials/00000000-0000-4000-8000-000000000074'),
  ).toMatchObject({
    body: { result: 'passed', checkResults: [{ found: '42', outcome: 'passed' }] },
  });
});

test('a failed trial from before failure labels gets one rule label', async () => {
  for (let i = 0; i < 2; i++) {
    const read = await admin.call(
      'GET',
      '/api/projects/' + sampleProject.id + '/trials/00000000-0000-4000-8000-000000000075',
    );
    expect(read.body).toMatchObject({
      category: 'harness_crash',
      labels: [{ source: 'rule', category: 'harness_crash' }],
    });
  }
});

test('overlapping task sets get independent tasks in place while a publication keeps its approval', async () => {
  const project = '00000000-0000-7000-8000-000000000901';
  const shared = '00000000-0000-7000-8000-000000000902';
  const first = '00000000-0000-7000-8000-000000000903';
  const other = '00000000-0000-7000-8000-000000000904';
  const published = '00000000-0000-7000-8000-000000000905';
  const read = async (path: string) =>
    (await admin.call('GET', '/api/projects/' + project + '/' + path)).body;
  const tasks = taskListSchema.parse(await read('tasks'));
  expect(tasks).toHaveLength(4);
  const draftSet = '00000000-0000-7000-8000-000000000907';
  const draftCopy = tasks.find((t) => t.taskSetId === draftSet);
  expect(draftCopy).toMatchObject({ key: 'first', versionId: '', hasMyDraft: true });
  expect(await read('tasks/' + String(draftCopy?.taskId) + '/draft')).toMatchObject({
    basedOnVersionId: null,
    content: { reasoning: 'First draft' },
  });
  const copy = tasks.find((t) => t.key === 'shared' && t.taskId !== shared);
  expect(copy).toMatchObject({ taskSetId: other, state: 'draft', hasMyDraft: false });
  expect(copy?.versionId).not.toBe(published);
  expect(await read('task-sets')).toMatchObject([
    { id: other, taskIds: [first, copy?.taskId] },
    { id: project, taskIds: [shared] },
    { id: draftSet, taskIds: [draftCopy?.taskId] },
  ]);
  expect(await read('task-sets/' + other + '/versions')).toMatchObject([
    { number: 1, taskVersionIds: [published] },
  ]);
  expect(await read('task-versions/' + published)).toMatchObject({
    taskId: shared,
    taskSetId: project,
    review: { label: 'Approved' },
    hasMyDraft: true,
  });
  expect(await read('tasks/' + shared + '/draft')).toMatchObject({
    basedOnVersionId: published,
    content: { reasoning: 'Private notes' },
  });
  expect(await read('tasks/' + String(copy?.taskId) + '/versions')).toMatchObject([
    {
      ownerId: '01a2b457-dbed-70ef-a79e-3ff90bc78c11',
      contentHash: '9e526c6077441f9a6c1e26ced16b9357f488613a25316c79b0e1c66b2facf579',
      startingFiles: [{ path: 'orders.csv', content: 'order,amount\n2201,12\n2202,9\n2203,21\n' }],
      checks: [{ name: 'Total stated' }],
      runs: [],
    },
  ]);
});

test('an unassigned private draft stays archived and restores at the end of Project tasks', async () => {
  const project = '00000000-0000-7000-8000-000000000901';
  const orphan = '00000000-0000-7000-8000-000000000906';
  const base = '/api/projects/' + project;
  const read = async (path: string) => (await admin.call('GET', base + path)).body;
  expect(await read('/items?show=archived')).toMatchObject([{ id: orphan, kind: 'task' }]);
  expect((await admin.call('POST', base + '/items/task/' + orphan + '/restore')).status).toBe(201);
  expect(await read('/task-sets')).toContainEqual(
    expect.objectContaining({
      id: project,
      taskIds: ['00000000-0000-7000-8000-000000000902', orphan],
    }),
  );
  expect(await read('/tasks/' + orphan + '/draft')).toMatchObject({
    basedOnVersionId: null,
    content: { reasoning: 'Not yet ready' },
  });
  expect(await read('/tasks')).toContainEqual(
    expect.objectContaining({ taskId: orphan, taskSetId: project, number: 0, hasMyDraft: true }),
  );
});

test('an enabled deployment protects the frozen profile from archive', async () => {
  const result = await admin.call(
    'POST',
    project + '/items/profile/00000000-0000-7000-8000-000000000090/archive',
  );
  expect(result.status).toBe(409);
});

test('deployment history pins the old profile per publication and never assigns an ambiguous mapping', async () => {
  const rows = await deployments();
  for (const d of rows.filter((d) => d.slug === 'file-analyst')) {
    expect(d).toMatchObject({
      profileVersionId: '00000000-0000-7000-8000-000000000091',
      enabled: true,
    });
  }
  expect(rows).toContainEqual(
    expect.objectContaining({
      slug: 'retired-analyst',
      profileVersionId: '00000000-0000-7000-8000-000000000092',
      enabled: false,
    }),
  );
  const ambiguous = rows.find((d) => d.slug === 'ambiguous' && d.channel === 'chat');
  expect(ambiguous).toMatchObject({ enabled: false, profileVersionId: null });
  if (!ambiguous) throw new Error('Missing deployment');
  const result = await admin.call('PUT', project + '/deployments/' + ambiguous.id, {
    enabled: true,
    confirmed: true,
  });
  expect(result.status).toBe(409);
  expect((await deployments()).find((d) => d.id === ambiguous.id)).toEqual(ambiguous);
});

const oldPlan = project + '/experiments/00000000-0000-7000-8000-00000000013';
const mappedConfig = '00000000-0000-7000-8000-000000000093';
const firstProfile = '00000000-0000-7000-8000-000000000091';

test('Chat shows the recorded choice on reopening and the frozen choice before starting', async () => {
  const rows = await deployments();
  const list = z
    .array(z.object({ id: z.guid(), deploymentId: z.guid().nullable(), config: z.unknown() }))
    .parse((await admin.call('GET', project + '/chats')).body);
  const options = z
    .object({ deployments: z.array(z.looseObject({ id: z.guid() })) })
    .parse((await admin.call('GET', project + '/chat-options')).body);
  for (const slug of ['before-profiles', 'recorded', 'explicit-null']) {
    const deployment = rows.find((d) => d.slug === slug && d.channel === 'chat');
    const previous = list.find((c) => c.deploymentId === deployment?.id);
    if (!deployment || !previous) throw new Error('Missing saved conversation for ' + slug);
    const profileVersionId = slug === 'explicit-null' ? null : firstProfile;
    expect(previous.config).toMatchObject({ profileVersionId });
    expect((await admin.call('GET', project + '/chats/' + previous.id)).body).toMatchObject({
      config: { profileVersionId },
    });
    expect(options.deployments.find((d) => d.id === deployment.id)).toMatchObject({
      profileVersionId,
      unresolved: false,
    });
  }
});

test('a migrated API deployment at its rate limit still leaves Chat its own slot', async () => {
  const rows = (await deployments()).filter((d) => d.slug === 'recorded');
  const chat = rows.find((d) => d.channel === 'chat');
  const api = rows.find((d) => d.channel === 'api');
  if (!chat || !api) throw new Error('Missing migrated deployments');
  const dashboard = dashboardSchema.parse((await admin.call('GET', project + '/dashboard')).body);
  expect(dashboard.deployments.find((d) => d.id === api.id)).toMatchObject({
    callsPerMinute: 1,
    callsLastMinute: 1,
  });
  expect(dashboard.deployments.find((d) => d.id === chat.id)).toMatchObject({
    unknownReplies: 0,
    sharedAllowance: { spentTodayUsd: 0, unknownReplies: 1 },
  });
  const chats = project + '/chats';
  const started = await admin.call('POST', chats, { deploymentId: chat.id });
  const { id } = z.object({ id: z.guid() }).parse(started.body);
  expect((await admin.call('POST', chats + '/' + id + '/messages', { text: 'Help' })).status).toBe(
    202,
  );
});

test('an unmapped publication needs one recorded profile choice, including an explicit No profile', async () => {
  const rows = (await deployments()).filter((d) => d.channel === 'chat');
  const bySlug = (slug: string) => {
    const row = rows.find((d) => d.slug === slug);
    if (!row) throw new Error('Missing deployment ' + slug);
    return row;
  };
  for (const slug of ['recorded', 'before-profiles']) {
    const d = bySlug(slug);
    expect(d).toMatchObject({ enabled: true, profileVersionId: firstProfile });
    const started = await admin.call('POST', project + '/chats', { deploymentId: d.id });
    expect(started.body).toMatchObject({
      config: { settings: { profiles: { mode: 'named', profileVersionId: firstProfile } } },
    });
  }
  expect(bySlug('explicit-null')).toMatchObject({
    enabled: true,
    profileVersionId: null,
    changes: [{ unresolved: false }],
  });
  for (const slug of ['conflicting', 'unrecorded']) {
    const d = bySlug(slug);
    expect(d).toMatchObject({ enabled: false, changes: [{ unresolved: true }] });
    expect(
      await admin.call('PUT', project + '/deployments/' + d.id, {
        enabled: true,
        confirmed: true,
      }),
    ).toMatchObject({ status: 409, body: { code: 'profile_choice_required' } });
  }
  // The previous File analyst version predated profile settings and had no recorded chat.
  expect(bySlug('file-analyst').changes).toMatchObject([
    { unresolved: false },
    { unresolved: true },
  ]);
});

test('an old profile shared across harnesses runs only in its compatible frozen publications', async () => {
  const chat = (await deployments()).find(
    (d) => d.channel === 'chat' && d.slug === 'shared-analyst',
  );
  if (!chat) throw new Error('Missing deployment');
  const named = '00000000-0000-7000-8000-000000000151';
  const profileVersionId = '00000000-0000-7000-8000-000000000150';
  const start = () => admin.call('POST', project + '/chats', { deploymentId: chat.id });
  const choice = { mode: 'named', profileVersionId };
  expect(await start()).toMatchObject({
    status: 201,
    body: { config: { settings: { profiles: choice } } },
  });
  const restore = (index: number) =>
    admin.call('PUT', project + '/deployments/' + chat.id, {
      restoreChangeId: z.array(z.object({ id: z.int() })).parse(chat.changes)[index]?.id,
      confirmed: true,
    });
  const refusal = z.object({ status: z.literal(400), body: z.object({ message: z.string() }) });
  expect(refusal.parse(await restore(1)).body.message).toMatch(/seed memory/i);
  expect(await restore(2)).toMatchObject({ status: 200, body: { configVersionId: named } });
  const create = await admin.call('POST', project + '/deployments', {
    channel: 'chat',
    name: 'Different use',
    configVersionId: named,
    enabled: true,
    confirmed: true,
  });
  // Fresh publications accept only saved model and harness versions.
  expect(create.status).toBe(400);
});

test('archived keys cannot recover their files on either address, while ordinary pauses preserve access', async () => {
  const rows = (await deployments()).filter((d) => d.channel === 'api');
  const retired = rows.find((d) => d.slug === 'retired-analyst');
  const active = rows.find((d) => d.slug === 'file-analyst');
  if (!retired || !active) throw new Error('Missing API deployment');
  const file = (path: string, key: string) =>
    fetch(origin + '/api/v1/' + path + '/sessions/existing/files/amount.txt', {
      headers: { authorization: 'Bearer ' + key },
    });
  for (const address of ['agents/retired-analyst', 'deployments/' + retired.id])
    expect((await file(address, keys.ARCHIVED_KEY_HASH)).status).toBe(401);
  const controls = project + '/deployments/';
  expect((await admin.call('GET', controls + retired.id + '/api-keys')).body).toMatchObject([
    {
      revokedAt: null,
      legacyArchivedAt: '2026-12-21T08:00:00.000Z',
    },
  ]);
  const enable = (id: string, enabled: boolean) =>
    admin.call('PUT', controls + id, { enabled, confirmed: true });
  expect((await enable(retired.id, true)).status).toBe(200);
  expect((await file('deployments/' + retired.id, keys.ARCHIVED_KEY_HASH)).status).toBe(401);
  expect((await enable(active.id, false)).status).toBe(200);
  expect(await (await file('deployments/' + active.id, keys.ACTIVE_KEY_HASH)).text()).toBe('USD');
});

test('a repeat keeps different recorded profiles of one config and leaves its source untouched', async () => {
  const address = oldPlan + '1';
  const original = await readExperiment(admin, address);
  const before = await admin.call('GET', address + '/trials');
  const made = await admin.call('POST', address + '/repeats');
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const repeat = project + '/experiments/' + z.object({ id: z.guid() }).parse(made.body).id;
  expect((await readExperiment(admin, repeat)).plan).toEqual(original.plan);
  const trials = z
    .array(
      z.object({
        configVersionId: z.guid(),
        taskVersionId: z.guid(),
        profileVersionId: z.guid().nullable(),
      }),
    )
    .parse((await admin.call('GET', repeat + '/trials')).body);
  expect(trials).toHaveLength(4);
  expect(trials.filter((t) => t.configVersionId === mappedConfig)).toEqual(
    expect.arrayContaining([
      {
        configVersionId: mappedConfig,
        taskVersionId: sampleProject.taskVersionId,
        profileVersionId: firstProfile,
      },
      {
        configVersionId: mappedConfig,
        taskVersionId: '00000000-0000-7000-8000-000000000130',
        profileVersionId: '00000000-0000-7000-8000-000000000092',
      },
    ]),
  );
  expect((await readExperiment(admin, address)).plan).toEqual(original.plan);
  expect(await admin.call('GET', address + '/trials')).toEqual(before);
});

test('a draft with competing profiles explains the version choice and cannot launch', async () => {
  const address = oldPlan + '2';
  const draft = await readExperiment(admin, address);
  expect(draft.review.ready).toBe(false);
  const reasons = draft.review.readiness
    .filter((r) => r.state === 'blocked')
    .map((r) => r.text)
    .join();
  expect(reasons).toMatch(
    /House config v3.*Saved instructions v1.*Saved instructions v2.*No profile/i,
  );
  expect((await admin.call('POST', address + '/start')).status).toBe(409);
  expect((await readExperiment(admin, address)).lock).toBeNull();
  const plan = { ...draft.plan, baselineId: '01a2b457-dc28-736c-b3ce-d30c7acc33bb' };
  expect((await admin.call('PUT', address, { name: draft.name, plan })).status).toBe(200);
  expect((await admin.call('POST', address + '/start')).status).toBe(202);
});

test('a copy and a saved setup retain the one applicable profile before the source is saved', async () => {
  const source = oldPlan + '3';
  const original = await readExperiment(admin, source);
  const id = z.object({ id: z.guid() });
  const setup = id.parse(
    (
      await admin.call('POST', project + '/saved-setups', {
        name: 'Currency policy',
        experimentId: original.id,
      })
    ).body,
  );
  for (const result of [
    await admin.call('POST', source + '/copies'),
    await admin.call('POST', project + '/experiments', {
      name: 'Currency',
      savedSetupId: setup.id,
    }),
  ]) {
    const address = project + '/experiments/' + id.parse(result.body).id;
    const { name, plan } = await readExperiment(admin, address);
    expect(plan).not.toHaveProperty('agentIds');
    const saved = await admin.call('PUT', address, { name, plan });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const updated = await readExperiment(admin, address);
    expect(
      (await admin.call('GET', project + '/config-versions/' + (updated.plan.baselineId ?? '')))
        .body,
    ).toMatchObject({
      settings: { profiles: { mode: 'named', profileVersionId: firstProfile } },
    });
  }
  expect((await readExperiment(admin, source)).plan).toEqual(original.plan);
});

test('saving an older draft with only one applicable profile preserves that exact version', async () => {
  const address = oldPlan + '3';
  const { name, plan } = await readExperiment(admin, address);
  expect(plan.analysis.groupBy).toBe('measure');
  expect(plan).not.toHaveProperty('agentIds');
  expect((await admin.call('PUT', address, { name, plan })).status).toBe(200);
  const saved = await readExperiment(admin, address);
  const config = await admin.call(
    'GET',
    project + '/config-versions/' + (saved.plan.baselineId ?? ''),
  );
  expect(config.body).toMatchObject({
    settings: { profiles: { mode: 'named', profileVersionId: firstProfile } },
  });
  expect((await admin.call('POST', address + '/start')).status).toBe(202);
  expect((await admin.call('GET', address + '/trials')).body).toContainEqual(
    expect.objectContaining({ profileVersionId: firstProfile }),
  );
});

test('an archived publication stays readable but cannot supply a new plan', async () => {
  const base = '/api/projects/00000000-0000-7000-8000-000000000901';
  const setId = '00000000-0000-7000-8000-000000000904';
  const read = async (path: string) => (await admin.call('GET', base + path)).body;
  const publication = '/task-sets/' + setId + '/versions';
  const [published] = z
    .object({ id: z.guid() })
    .array()
    .parse(await read(publication));
  if (!published) throw new Error('Missing historical publication');
  const tasks = taskListSchema.parse(await read('/tasks?taskSetId=' + setId));
  const items = [...tasks.map((t) => 'task/' + t.taskId), 'task_set/' + setId];
  for (const item of items)
    expect((await admin.call('POST', base + '/items/' + item + '/archive')).status).toBe(201);
  try {
    const name = 'Active sets only';
    const { id } = z
      .object({ id: z.guid() })
      .parse((await admin.call('POST', base + '/experiments', { name })).body);
    const address = base + '/experiments/' + id;
    const draft = await readExperiment(admin, address);
    expect(draft.taskSetChoices).toEqual([]);
    expect(draft.plan.taskSetVersionId).toBeNull();
    const plan = { ...draft.plan, taskSetVersionId: published.id };
    expect((await admin.call('PUT', address, { name, plan })).status).toBe(400);
    expect(await read(publication)).toMatchObject([published]);
  } finally {
    for (const item of items.reverse())
      await admin.call('POST', base + '/items/' + item + '/restore');
  }
});

test('reports and run comparisons distinguish the profile recorded for each historical task', async () => {
  const get = async (path: string) => (await admin.call('GET', path)).body;
  const versions = [
    {
      versionId: sampleProject.taskVersionId,
      profile: { versionId: firstProfile, number: 1, name: 'Saved instructions' },
    },
    {
      versionId: '00000000-0000-7000-8000-000000000130',
      profile: {
        versionId: '00000000-0000-7000-8000-000000000092',
        number: 2,
        name: 'Saved instructions',
      },
    },
  ];
  expect(await get(oldPlan + '1/report')).toMatchObject({
    taskVersions: versions.map(({ versionId, profile }) => ({
      versionId,
      configs: [{ configVersionId: mappedConfig, profile }, { profile: null }],
    })),
  });
  const { runs } = z
    .object({ runs: z.array(z.object({ number: z.number(), id: z.guid() })) })
    .parse(await get(project + '/runs'));
  const a = runs.find((r) => r.number === 3);
  const b = runs.find((r) => r.number === 4);
  if (!a || !b) throw new Error('Missing pre-upgrade runs');
  expect(await get(project + '/runs/compare?a=' + a.id + '&b=' + b.id)).toMatchObject({
    a: { taskSet: { number: 2 }, taskVersions: versions },
    b: { taskSet: { number: 2 }, taskVersions: [{ profile: null }, { profile: null }] },
  });
});
