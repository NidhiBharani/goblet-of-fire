import { setupAnswer } from '../src/platform/platform.schema.js';
import type { INestApplication } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { newPassword, Platform, usePasswordLink, Visitor, type Answer } from './platform.js';
import {
  freePort,
  startGradingService,
  startSilentServer,
  type RunningService,
} from './services.js';

let platform: Platform;
let grading: RunningService;
let app: INestApplication | undefined;
let adminCookie: string;

beforeAll(async () => {
  [platform, grading] = await Promise.all([Platform.start(), startGradingService()]);
  const started = await platform.startApi();
  const admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  adminCookie = admin.cookie;
  await started.app.close();
}, 120_000);

afterAll(async () => {
  await Promise.all([platform.stop(), grading.stop()]);
});

afterEach(async () => {
  await app?.close();
});

/** Asks as the signed-in admin, on an API that is given these addresses. */
async function readStatus(addresses: Record<string, string>): Promise<Answer> {
  const started = await platform.startApi({ env: { GRADING_URL: grading.url, ...addresses } });
  app = started.app;
  const admin = new Visitor(started.origin);
  admin.cookie = adminCookie;
  return admin.call('GET', '/api/status');
}

test('reports every dependency as reachable when all are running', async () => {
  expect(await readStatus({})).toEqual({
    status: 200,
    body: {
      dependencies: [
        { name: 'postgresql', reachable: true },
        { name: 'redis', reachable: true },
        { name: 'grading-service', reachable: true },
      ],
      // No model gateway runs here, and only it knows. The browser flows read its answers.
      proxyLink: null,
    },
  });
});

test.each([
  { down: 'redis', setting: 'REDIS_URL', url: 'redis://127.0.0.1:PORT' },
  { down: 'grading-service', setting: 'GRADING_URL', url: 'http://127.0.0.1:PORT' },
])('reports only $down as not reachable when nothing listens there', async (dependency) => {
  const { status, body } = await readStatus({
    [dependency.setting]: dependency.url.replace('PORT', String(await freePort())),
  });

  expect(status).toBe(200);
  expect(body).toEqual({
    dependencies: ['postgresql', 'redis', 'grading-service'].map((name) => ({
      name,
      reachable: name !== dependency.down,
    })),
    proxyLink: null,
  });
});

// Without PostgreSQL nobody's session can be checked, so all the API may say is that it is away.
const databaseIsAway = { status: 503, body: { notReachable: 'postgresql' } };

test('says that PostgreSQL is not reachable when nothing listens there', async () => {
  const address = `127.0.0.1:${String(await freePort())}`;

  expect(
    await readStatus({ DATABASE_URL: `postgresql://postgres:test@${address}/goblet` }),
  ).toMatchObject(databaseIsAway);
});

test('answers within a few seconds when every dependency accepts but never replies', async () => {
  const silent = await startSilentServer();
  const address = `127.0.0.1:${String(silent.port)}`;
  const started = Date.now();

  const answer = await readStatus({
    DATABASE_URL: `postgresql://postgres:test@${address}/goblet`,
    REDIS_URL: `redis://${address}`,
    GRADING_URL: `http://${address}`,
  });

  expect(answer).toMatchObject(databaseIsAway);
  expect(Date.now() - started).toBeLessThan(5_000);
  await silent.stop();
});

test('answers within a few seconds when nothing but PostgreSQL ever replies', async () => {
  const silent = await startSilentServer();
  const address = `127.0.0.1:${String(silent.port)}`;
  const started = Date.now();

  const { body } = await readStatus({
    REDIS_URL: `redis://${address}`,
    GRADING_URL: `http://${address}`,
    GATEWAY_CONTROL_URL: `http://${address}`,
  });

  expect(body).toEqual({
    dependencies: [
      { name: 'postgresql', reachable: true },
      { name: 'redis', reachable: false },
      { name: 'grading-service', reachable: false },
    ],
    proxyLink: null,
  });
  expect(Date.now() - started).toBeLessThan(5_000);
  await silent.stop();
});

test('setup names every missing service while grading and the database still answer', async () => {
  const started = await platform.startApi({
    env: { GRADING_URL: grading.url, REDIS_URL: 'redis://127.0.0.1:' + String(await freePort()) },
  });
  app = started.app;
  const admin = new Visitor(started.origin);
  admin.cookie = adminCookie;
  const { checklist, services } = setupAnswer.parse((await admin.call('GET', '/api/setup')).body);
  expect(checklist.map((i) => i.key)).toEqual([
    'proxy_link',
    'model_assignments',
    'harness_adapters',
    'email',
    'people',
    'task_review',
  ]);
  expect(checklist.find((row) => row.key === 'model_assignments')?.detail).toContain(
    'Default model not assigned',
  );
  expect(services).toHaveLength(7);
  for (const row of services) {
    expect(row.state).toBe(
      ['database', 'grading_service'].includes(row.key) ? 'ready' : 'action_needed',
    );
    if (row.state === 'action_needed') {
      expect(row.fixAt).toMatch(/^\//);
      expect(row.detail).toBeTruthy();
    }
  }
});
