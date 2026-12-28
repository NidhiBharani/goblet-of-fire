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
let origin: string;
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
  origin = started.origin;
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

test('an API key names one deployment and cannot select a config, even on a disabled endpoint', async () => {
  const api = await create('Access', 'api');
  const chat = await create('Access', 'chat');
  const other = await create('Other access', 'api');
  const keys = (deployment: string) => path + '/' + deployment + '/api-keys';
  const input = { name: 'Orders', details: false };
  expect((await admin.call('POST', keys(chat), input)).status).toBe(404);
  const created = await admin.call('POST', keys(api), input);
  expect(created.status).toBe(201);
  const appKey = id.extend({ key: z.string() }).parse(created.body);
  const listed = (await admin.call('GET', keys(api))).body;
  expect(listed).toMatchObject([{ ...input, deploymentId: api, id: appKey.id, revokedAt: null }]);
  expect(JSON.stringify(listed)).not.toContain(appKey.key);
  expect((await admin.call('GET', keys(other))).body).toEqual([]);
  expect((await admin.call('DELETE', keys(other) + '/' + appKey.id)).status).toBe(404);
  const external = id.parse(
    (await admin.call('POST', '/api/projects', { name: 'Another API owner' })).body,
  );
  const wrongProject = keys(api).replace(project, '/api/projects/' + external.id);
  expect((await admin.call('GET', wrongProject)).status).toBe(404);
  expect((await admin.call('POST', wrongProject, input)).status).toBe(404);
  expect((await admin.call('DELETE', wrongProject + '/' + appKey.id)).status).toBe(404);
  const call = (deployment: string, input: object) =>
    fetch(origin + '/api/v1/deployments/' + deployment + '/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + appKey.key },
      body: JSON.stringify({ message: 'Hello', ...input }),
    });
  for (const target of [other, chat]) expect((await call(target, {})).status).toBe(401);
  const disable = await admin.call('PUT', path + '/' + api, { enabled: false, confirmed: true });
  expect(disable.status).toBe(200);
  for (const input of [{ config: 'house-config@1' }, { config: null }, { configVersionId }]) {
    const refused = await call(api, input);
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ error: { code: 'config_override' } });
  }
  expect(await (await call(api, {})).json()).toMatchObject({
    error: { code: 'deployment_disabled' },
  });
  expect((await admin.call('DELETE', keys(api) + '/' + appKey.id)).status).toBe(200);
  expect((await call(api, {})).status).toBe(401);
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
