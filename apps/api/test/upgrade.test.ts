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

let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;

beforeAll(async () => {
  platform = await Platform.start({}, (url) => {
    prepare(url, LAST, 'milestone-1.sql');
    prepare(url, '20261227400000_runs', 'milestone-2.sql');
    prepare(url, '20261228110200_deleted_spend', 'task-ownership.sql');
    // Retry the ownership conversion before deploying later migrations.
    const ownership = '20261229010000_task_ownership';
    prepare(url, ownership);
    runPrisma(
      url,
      'db',
      'execute',
      '--file',
      resolve(import.meta.dirname, '../prisma/migrations', ownership, 'migration.sql'),
    );
  });
  const started = await platform.startApi();
  ({ app } = started);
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
      const sql = readFileSync(resolve(import.meta.dirname, 'data', file), 'utf8');
      writeFileSync(data, sql.replaceAll('a-harness', scriptHarness().manifest.name));
      runPrisma(databaseUrl, 'db', 'execute', '--file', data);
    }
  } finally {
    rmSync(folder, { recursive: true });
  }
}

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

    expect(await read('agents')).toContainEqual(
      expect.objectContaining({ ...agent, profileId: anyId, taskCount: 1 }),
    );
    expect(await read('task-sets/' + id + '/versions')).toMatchObject([
      { number: 1, taskVersionIds: [taskVersionId] },
    ]);
    expect(await read('tasks')).toMatchObject([
      { ...task, checkTypes: ['final_answer_matches'], allowedDomains: [] },
    ]);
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
      profiles: { mode: 'each_agents_own', versions: [] },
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
  const execution = { ...saved.plan.execution, spendingCap: { unit: 'tokens', amount: 1_000_000 } };
  const body = { name: saved.name, plan: { ...saved.plan, execution } };
  expect((await admin.call('PUT', draft, body)).status).toBe(200);
  expect((await admin.call('POST', draft + '/start')).body).toMatchObject({
    state: 'running',
    plan,
    lock: { trials: { waiting: 2 } },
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
