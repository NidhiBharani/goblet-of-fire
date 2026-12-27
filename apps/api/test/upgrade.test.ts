import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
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
  platform = await Platform.start({}, prepareMilestone1);
  const started = await platform.startApi();
  ({ app } = started);
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

/** Leaves the database as a platform of milestone 1 did: its migrations, and what its setup wrote. */
function prepareMilestone1(databaseUrl: string): void {
  const prisma = resolve(import.meta.dirname, '../prisma');
  const folder = mkdtempSync(join(tmpdir(), 'goblet-milestone-1-'));
  try {
    cpSync(join(prisma, 'migrations'), join(folder, 'migrations'), {
      recursive: true,
      filter: (path) => !/^\d+_/.test(basename(path)) || basename(path) <= LAST,
    });
    const config = join(folder, 'prisma.config.mjs');
    const content = {
      schema: join(prisma, 'schema.prisma'),
      migrations: { path: join(folder, 'migrations') },
      datasource: { url: databaseUrl },
    };
    writeFileSync(config, `export default ${JSON.stringify(content)};`);
    runPrisma(databaseUrl, 'migrate', 'deploy', '--config', config);
  } finally {
    rmSync(folder, { recursive: true });
  }
  const data = resolve(import.meta.dirname, 'data/milestone-1.sql');
  runPrisma(databaseUrl, 'db', 'execute', '--file', data);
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

    expect(await read('agents')).toEqual([{ ...agent, taskCount: 1 }]);
    expect(await read('task-sets/' + id + '/versions')).toMatchObject([
      { number: 1, taskVersionIds: [taskVersionId] },
    ]);
    expect(await read('tasks')).toMatchObject([{ ...task, checkTypes: ['final_answer_matches'] }]);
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

test('earlier trials still have their check evidence', async () => {
  const base = '/api/projects/' + sampleProject.id;
  expect(
    await admin.call('GET', base + '/trials/00000000-0000-4000-8000-000000000074'),
  ).toMatchObject({
    body: { result: 'passed', checkResults: [{ found: '42', outcome: 'passed' }] },
  });
});
