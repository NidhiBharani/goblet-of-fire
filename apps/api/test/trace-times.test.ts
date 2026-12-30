import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { runPrisma } from './platform.js';
import { startPostgres, type RunningService } from './services.js';

// The migration that gives each saved tool result and model call its time.
const added = '20261230080000_trace_times';
const attemptId = randomUUID();

let postgres: RunningService;
let database: PrismaClient;

const migrate = (name: string) => {
  runPrisma(postgres.url, 'db', 'execute', '--file', `prisma/migrations/${name}/migration.sql`);
};
const at = (seconds: number) => new Date(Date.UTC(2026, 11, 1, 12, 0, seconds)).toISOString();
const call = (id: string, seconds: number, args: unknown = {}) => ({
  type: 'tool_call',
  arguments: args,
  time: at(seconds),
  call_id: id,
});
const result = (id: string, seconds: number, duration: number | null, output = '') => ({
  type: 'tool_result',
  time: at(seconds),
  call_id: id,
  output,
  duration_ms: duration,
});

beforeAll(async () => {
  postgres = await startPostgres();
  database = new PrismaClient({ adapter: new PrismaPg({ connectionString: postgres.url }) });
  const folders = readdirSync('prisma/migrations', { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name)
    .sort();
  for (const name of folders) if (name < added) migrate(name);
}, 120_000);

afterAll(async () => {
  await database.$disconnect();
  await postgres.stop();
});

test('saved tool results get the time they took, whatever a tool printed', async () => {
  const events: [event: object, toolMs: number | null][] = [
    [call('a', 0), null],
    [result('a', 9, 40), 40],
    [call('b', 10, { call_id: 'a', type: 'tool_result', duration_ms: 7 }), null],
    // Half a surrogate pair, two NULs in a row, and a backslash before the letters of a NUL.
    [result('b', 12, null, '\ud83d \0\0 \\u0000 "duration_ms":5'), 2_000],
    // An id used again belongs to the later call.
    [call('a', 20), null],
    [result('a', 21, null), 1_000],
    [result('never called', 30, null), 0],
    [call('late clock', 40), null],
    [result('late clock', 39, null), 0],
    [{ type: 'message', time: at(41), text: '"tool_result" \0' }, null],
    [{ type: 'model_call', time: at(42) }, null],
  ];
  const calledAt = events.length;
  await database.$transaction(async (tx) => {
    // Alone, without the rows they refer to.
    await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
    for (const [index, [event]] of events.entries())
      await tx.$executeRaw`
        INSERT INTO "TraceEvent" VALUES (${attemptId}::uuid, ${index + 1}, ${JSON.stringify(event)}::json)`;
    await tx.$executeRaw`
      INSERT INTO "ModelCall" ("attemptId", position, purpose, "modelAskedFor", "durationMs", "rateLimitWaitMs", retries, ending)
      VALUES (${attemptId}::uuid, ${calledAt}, 'agent', 'sample', 1, 0, 0, 'answered')`;
  });

  migrate(added);

  const saved = await database.traceEvent.findMany({ orderBy: { position: 'asc' } });
  expect(saved.map(({ toolMs }) => toolMs)).toEqual(events.map(([, toolMs]) => toolMs));
  expect(saved.map(({ event }) => event)).toEqual(events.map(([event]) => event));
  expect(await database.modelCall.findMany({ select: { at: true } })).toEqual([
    { at: new Date(at(42)) },
  ]);
});
