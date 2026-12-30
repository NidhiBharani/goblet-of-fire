import { readdirSync } from 'node:fs';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { runPrisma } from './platform.js';
import { startPostgres, type RunningService } from './services.js';

// ADR-0021: the migration stops at an older record, changes nothing, and keeps current records.
const removal = '20261230050000_remove_legacy';
const id = '01a2c000-0000-7000-8000-000000000001';

let postgres: RunningService;
let database: PrismaClient;

const migrate = (name: string) => {
  const file = `prisma/migrations/${name}/migration.sql`;
  runPrisma(postgres.url, 'db', 'execute', '--file', file);
};

/** Adds a row alone, without the rows it refers to. */
async function insert(table: string, row: Record<string, unknown>): Promise<void> {
  await database.$transaction([
    database.$executeRaw`SET LOCAL session_replication_role = replica`,
    database.$executeRawUnsafe(
      `INSERT INTO "${table}" SELECT * FROM jsonb_populate_record(NULL::"${table}", $1::jsonb)`,
      JSON.stringify(row),
    ),
  ]);
}

beforeAll(async () => {
  postgres = await startPostgres();
  database = new PrismaClient({ adapter: new PrismaPg({ connectionString: postgres.url }) });
  const names = readdirSync('prisma/migrations', { withFileTypes: true });
  for (const { name } of names.filter((entry) => entry.isDirectory()).sort(byName))
    if (name < removal) migrate(name);

  const made = { projectId: id, createdById: id, ownerId: id, createdAt: '2026-12-01T00:00:00Z' };
  await insert('Agent', { ...made, id, name: 'Order agent', slug: 'order-agent' });
  await insert('Config', { ...made, id, name: 'House', slug: 'house' });
  await insert('ConfigVersion', {
    id,
    configId: id,
    number: 1,
    note: 'Selected for execution',
    harnessBuildId: id,
    modelEntryId: id,
    settings: { stepBudget: 30, profiles: { mode: 'none' } },
    contentHash: 'unchanged',
    createdAt: made.createdAt,
    modelConfigVersionId: id,
    harnessConfigVersionId: id,
    modelEntryVersionId: id,
    harnessSettings: { stepBudget: 30 },
  });
  await insert('ReportVersion', {
    experimentId: id,
    number: 1,
    publishedById: id,
    publishedAt: made.createdAt,
    snapshot: {
      notes: 'Kept',
      agents: [],
      byAgent: {},
      earlierExperiments: [],
      taskVersions: [
        { id: 'second', configs: [] },
        { id: 'first', configs: [] },
      ],
    },
  });
}, 120_000);

afterAll(async () => {
  await database.$disconnect();
  await postgres.stop();
});

const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : 1);
const saved = () =>
  database.$queryRaw`
    SELECT v.settings, v."contentHash", r.snapshot
    FROM "ConfigVersion" v, "ReportVersion" r`;

test('the migration names an older record and changes nothing', async () => {
  const before = await saved();

  expect(() => {
    migrate(removal);
  }).toThrow(/older records before this migration: agents\./);

  expect(await saved()).toEqual(before);
  expect(await database.$queryRaw`SELECT name FROM "Agent"`).toEqual([{ name: 'Order agent' }]);
});

test('current records keep their content once the older one is moved', async () => {
  await database.$executeRaw`DELETE FROM "Agent"`;

  migrate(removal);

  expect(await saved()).toEqual([
    {
      settings: { stepBudget: 30 },
      contentHash: 'unchanged',
      snapshot: {
        notes: 'Kept',
        earlierExperiments: [],
        taskVersions: [{ id: 'second' }, { id: 'first' }],
      },
    },
  ]);
  await expect(
    database.$executeRaw`UPDATE "ReportVersion" SET number = 2`,
    'versions are insert-only again',
  ).rejects.toThrow(/never changed or deleted/);
});
