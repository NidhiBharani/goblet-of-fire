import type { INestApplication } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { createApp } from '../src/app.js';
import {
  freePort,
  startGradingService,
  startPostgres,
  startRedis,
  startSilentServer,
  type RunningService,
} from './services.js';

let postgres: RunningService;
let redis: RunningService;
let grading: RunningService;
let app: INestApplication | undefined;

beforeAll(async () => {
  [postgres, redis, grading] = await Promise.all([
    startPostgres(),
    startRedis(),
    startGradingService(),
  ]);
}, 120_000);

afterAll(async () => {
  await Promise.all([postgres.stop(), redis.stop(), grading.stop()]);
});

afterEach(async () => {
  await app?.close();
});

async function readStatus(addresses: {
  databaseUrl: string;
  redisUrl: string;
  gradingUrl: string;
}): Promise<unknown> {
  app = await createApp(addresses);
  await app.listen(0, '127.0.0.1');
  const response = await fetch(`${await app.getUrl()}/api/status`);
  expect(response.status).toBe(200);
  return response.json();
}

test('reports every dependency as reachable when all are running', async () => {
  const status = await readStatus({
    databaseUrl: postgres.url,
    redisUrl: redis.url,
    gradingUrl: grading.url,
  });

  expect(status).toEqual({
    dependencies: [
      { name: 'postgresql', reachable: true },
      { name: 'redis', reachable: true },
      { name: 'grading-service', reachable: true },
    ],
  });
});

test.each([
  {
    down: 'postgresql',
    address: 'databaseUrl',
    url: 'postgresql://postgres:test@127.0.0.1:PORT/goblet',
  },
  { down: 'redis', address: 'redisUrl', url: 'redis://127.0.0.1:PORT' },
  { down: 'grading-service', address: 'gradingUrl', url: 'http://127.0.0.1:PORT' },
])('reports only $down as not reachable when nothing listens there', async (dependency) => {
  const status = await readStatus({
    databaseUrl: postgres.url,
    redisUrl: redis.url,
    gradingUrl: grading.url,
    [dependency.address]: dependency.url.replace('PORT', String(await freePort())),
  });

  expect(status).toEqual({
    dependencies: ['postgresql', 'redis', 'grading-service'].map((name) => ({
      name,
      reachable: name !== dependency.down,
    })),
  });
});

test('answers within a few seconds when every dependency accepts but never replies', async () => {
  const silent = await startSilentServer();
  const address = `127.0.0.1:${String(silent.port)}`;
  const started = Date.now();

  const status = await readStatus({
    databaseUrl: `postgresql://postgres:test@${address}/goblet`,
    redisUrl: `redis://${address}`,
    gradingUrl: `http://${address}`,
  });

  expect(status).toEqual({
    dependencies: [
      { name: 'postgresql', reachable: false },
      { name: 'redis', reachable: false },
      { name: 'grading-service', reachable: false },
    ],
  });
  expect(Date.now() - started).toBeLessThan(5_000);
  await silent.stop();
});
