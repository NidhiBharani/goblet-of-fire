import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import {
  newPassword,
  Platform,
  sampleProject,
  usePasswordLink,
  versionsToRun,
  Visitor,
} from './platform.js';

let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;
let project: string;
let path: string;
let configVersionId: string;
const time: unknown = expect.any(String);
const id = z.object({ id: z.guid() });

beforeAll(async () => {
  platform = await Platform.start();
  const started = await platform.startApi();
  app = started.app;
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  const projectId = await sampleProject(admin);
  project = '/api/projects/' + projectId;
  path = project + '/deployments';
  ({ configVersionId } = await versionsToRun(admin, projectId));
});
afterAll(async () => {
  await app.close();
  await platform.stop();
});

async function create(name: string, channel: 'chat' | 'api') {
  const result = await admin.call('POST', path, {
    name,
    channel,
    configVersionId,
    enabled: true,
    confirmed: true,
  });
  expect(result.status).toBe(201);
  return id.parse(result.body).id;
}

test('a confirmed selection is listed with its author and time, independently for each channel', async () => {
  const choice = { name: 'Refunds', channel: 'chat', configVersionId, enabled: true };
  expect((await admin.call('POST', path, choice)).status).toBe(400);
  const chat = await create('Refunds', 'chat');
  const api = await create('Refunds', 'api');
  expect(chat).not.toBe(api);
  const { account } = z
    .object({ account: id.extend({ name: z.string() }) })
    .parse((await admin.call('GET', '/api/session')).body);
  const rows = (await admin.call('GET', path)).body;
  for (const [deploymentId, channel] of [
    [chat, 'chat'],
    [api, 'api'],
  ]) {
    expect(rows).toContainEqual(
      expect.objectContaining({
        ...choice,
        id: deploymentId,
        channel,
        changes: [
          expect.objectContaining({
            configVersionId,
            changedById: account.id,
            changedBy: account.name,
            createdAt: time,
          }),
        ],
      }),
    );
  }
});

const deployments = z.array(
  z.looseObject({ id: z.guid(), changes: z.array(z.looseObject({ id: z.int() })) }),
);
async function read(deploymentId: string) {
  const rows = deployments.parse((await admin.call('GET', path)).body);
  const row = rows.find((d) => d.id === deploymentId);
  if (!row) throw new Error('Missing deployment');
  return row;
}
async function otherConfig(name: string) {
  const { modelEntryId, harnessBuildId } = z
    .object({ modelEntryId: z.guid(), harnessBuildId: z.guid() })
    .parse((await admin.call('GET', project + '/config-versions/' + configVersionId)).body);
  const created = await admin.call('POST', project + '/configs', {
    name,
    modelEntryId,
    harnessBuildId,
    reason: 'Update the refund policy',
  });
  return z.object({ configId: z.guid(), versionId: z.guid() }).parse(created.body);
}
test('switch, pause and restore keep separate history, version and limits on each deployment', async () => {
  const chat = await create('Help', 'chat');
  const api = await create('Help', 'api');
  const initial = await read(api);
  const first = (await read(chat)).changes[0]?.id;
  const { versionId } = await otherConfig('Refund policy');
  const update = (body: object, tail = '') =>
    admin.call('PUT', path + '/' + chat + tail, { ...body, confirmed: true });
  expect((await update({ configVersionId: versionId })).status).toBe(200);
  expect((await update({ enabled: false })).status).toBe(200);
  expect((await update({ callsPerMinute: 7, dailySpendUsd: 0.5 }, '/limits')).status).toBe(200);
  expect((await update({ restoreChangeId: initial.changes[0]?.id })).status).toBe(404);
  expect((await update({ restoreChangeId: first })).status).toBe(200);
  expect(await read(chat)).toMatchObject({
    enabled: false,
    configVersionId,
    callsPerMinute: 7,
    dailySpendUsd: 0.5,
    changes: [
      { action: 'restored', restoredFromId: first, configVersionId },
      { action: 'limits', callsPerMinute: 7, dailySpendUsd: 0.5 },
      { action: 'disabled', enabled: false },
      { action: 'switched', configVersionId: versionId },
      { action: 'created', enabled: true },
    ],
  });
  expect((await update({ enabled: true })).status).toBe(200);
  expect(await read(chat)).toMatchObject({
    enabled: true,
    configVersionId,
    callsPerMinute: 7,
    dailySpendUsd: 0.5,
  });
  expect(await read(api)).toEqual(initial);
});

test('an enabled deployment prevents archive, and an archived or foreign target cannot replace a working version', async () => {
  const { configId, versionId } = await otherConfig('Returns only');
  const target = await create('Archive test', 'api');
  const change = (input: object) =>
    admin.call('PUT', path + '/' + target, { ...input, confirmed: true });
  const archive = () => admin.call('POST', project + '/items/config/' + configId + '/archive');
  expect((await change({ configVersionId: versionId })).status).toBe(200);
  const switched = (await read(target)).changes[0]?.id;
  expect((await archive()).status).toBe(409);
  expect((await change({ configVersionId })).status).toBe(200);
  expect((await archive()).status).toBe(201);
  const before = await read(target);
  expect((await change({ restoreChangeId: switched })).status).toBe(404);
  expect((await change({ configVersionId: versionId })).status).toBe(404);
  const other = id.parse(
    (await admin.call('POST', '/api/projects', { name: 'Other support' })).body,
  );
  const foreign = '/api/projects/' + other.id + '/deployments';
  expect(
    (
      await admin.call('POST', foreign, {
        name: 'Wrong project',
        channel: 'api',
        configVersionId,
        enabled: true,
        confirmed: true,
      })
    ).status,
  ).toBe(404);
  expect(
    (await admin.call('PUT', foreign + '/' + target, { enabled: false, confirmed: true })).status,
  ).toBe(404);
  expect(await read(target)).toEqual(before);
});
