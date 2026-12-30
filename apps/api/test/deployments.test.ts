import { channelPair } from './channel-pair.js';
import type { ConfigPair } from '../src/configs/config.schema.js';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { Database } from '../src/database/database.js';
import { dashboardSchema } from '../src/reports/dashboard.schema.js';
import { newPassword, Platform, sampleProject, usePasswordLink, Visitor } from './platform.js';

const password = newPassword();
let platform: Platform;
let origin: string;
let app: NestExpressApplication;
let admin: Visitor;
let project: string;
let path: string;
let pair: ConfigPair;

const time: unknown = expect.any(String);
const id = z.object({ id: z.guid() });

beforeAll(async () => {
  platform = await Platform.start({ TEST_ACCOUNTS_PASSWORD: password });
  const started = await platform.startApi();
  app = started.app;
  origin = started.origin;
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  const projectId = await sampleProject(admin);
  project = '/api/projects/' + projectId;
  path = project + '/deployments';
  ({ pair } = await channelPair(admin, project, 'Desk'));
});
afterAll(async () => {
  await app.close();
  await platform.stop();
});

async function create(name: string, channel: 'chat' | 'api') {
  const result = await admin.call('POST', path, {
    name,
    channel,
    ...pair,
    enabled: true,
    confirmed: true,
  });
  expect(result).toMatchObject({
    status: 201,
    body: { ...pair, evaluated: false, warnings: ['Not evaluated'] },
  });
  return id.parse(result.body).id;
}

test('a confirmed selection is listed with its author and time, independently for each channel', async () => {
  const choice = { name: 'Refunds', channel: 'chat', ...pair, enabled: true };
  expect((await admin.call('POST', path, choice)).status).toBe(400);
  expect(await admin.call('POST', path + '/preview', pair)).toMatchObject({
    status: 201,
    body: { ...pair, evaluated: false, warnings: ['Not evaluated'] },
  });
  const chat = await create('Refunds', 'chat');
  const api = await create('Refunds', 'api');
  expect(chat).not.toBe(api);
  const snapshot = (await read(chat)).configVersionId;
  const request = { name: 'Snapshot bypass', channel: 'chat', enabled: true, confirmed: true };
  for (const body of [{ configVersionId: snapshot }, { ...pair, overrides: { temperature: 0.6 } }])
    expect((await admin.call('POST', path, { ...request, ...body })).status).toBe(400);
  expect((await admin.call('POST', project + '/chats', { configVersionId: snapshot })).status).toBe(
    400,
  );
  expect(
    (await admin.call('PUT', path + '/' + api, { configVersionId: snapshot, confirmed: true }))
      .status,
  ).toBe(400);
  const { account } = z
    .object({ account: id.extend({ name: z.string() }) })
    .parse((await admin.call('GET', '/api/session')).body);
  const rows = (await admin.call('GET', path)).body;
  const selected: unknown = expect.objectContaining({ ...pair, name: 'Desk v1 / Desk v1' });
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
            version: selected,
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
  z.looseObject({
    id: z.guid(),
    configVersionId: z.guid(),
    changes: z.array(z.looseObject({ id: z.int() })),
  }),
);
async function read(deploymentId: string) {
  const rows = deployments.parse((await admin.call('GET', path)).body);
  const row = rows.find((d) => d.id === deploymentId);
  if (!row) throw new Error('Missing deployment');
  return row;
}
test('switch, pause and restore keep separate history, version and limits on each deployment', async () => {
  const chat = await create('Help', 'chat');
  const api = await create('Help', 'api');
  const initial = await read(api);
  const original = await read(chat);
  const first = original.changes[0]?.id;
  const { pair: next } = await channelPair(admin, project, 'Refund policy');
  const harnessOnly = { ...pair, harnessConfigVersionId: next.harnessConfigVersionId };
  const update = (body: object, tail = '') =>
    admin.call('PUT', path + '/' + chat + tail, { ...body, confirmed: true });
  expect((await update(harnessOnly)).status).toBe(200);
  expect(await read(chat)).toMatchObject(harnessOnly);
  expect((await update(next)).status).toBe(200);
  expect(await read(chat)).toMatchObject(next);
  expect((await update({ enabled: false })).status).toBe(200);
  expect((await update({ callsPerMinute: 7, dailySpendUsd: 0.5 }, '/limits')).status).toBe(200);
  expect((await update({ restoreChangeId: initial.changes[0]?.id })).status).toBe(404);
  expect((await update({ restoreChangeId: first })).status).toBe(200);
  expect(await read(chat)).toMatchObject({
    enabled: false,
    ...pair,
    configVersionId: original.configVersionId,
    callsPerMinute: 7,
    dailySpendUsd: 0.5,
    changes: [
      { action: 'restored', restoredFromId: first, version: pair },
      { action: 'limits', callsPerMinute: 7, dailySpendUsd: 0.5 },
      { action: 'disabled', enabled: false },
      { action: 'switched', version: next },
      { action: 'switched', version: harnessOnly },
      { action: 'created', enabled: true },
    ],
  });
  expect((await update({ enabled: true })).status).toBe(200);
  expect(await read(chat)).toMatchObject({
    enabled: true,
    ...pair,
    configVersionId: original.configVersionId,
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
  for (const input of [
    { config: 'house-config@1' },
    { config: null },
    { configVersionId: api },
    pair,
    { overrides: {} },
    { harnessConfigVersionId: api },
  ]) {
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
  const { model, pair: next } = await channelPair(admin, project, 'Returns only');
  const target = await create('Archive test', 'api');
  const change = (input: object) =>
    admin.call('PUT', path + '/' + target, { ...input, confirmed: true });
  const archive = () =>
    admin.call('POST', project + '/model-configs/' + model.configId + '/archive');
  expect((await change(next)).status).toBe(200);
  const switched = (await read(target)).changes[0]?.id;
  expect((await archive()).status).toBe(409);
  expect((await change(pair)).status).toBe(200);
  expect((await archive()).status).toBe(201);
  const before = await read(target);
  expect((await change({ restoreChangeId: switched })).status).toBe(409);
  expect((await change(next)).status).toBe(409);
  const other = id.parse(
    (await admin.call('POST', '/api/projects', { name: 'Other support' })).body,
  );
  const foreign = '/api/projects/' + other.id + '/deployments';
  expect(
    (
      await admin.call('POST', foreign, {
        name: 'Wrong project',
        channel: 'api',
        ...pair,
        enabled: true,
        confirmed: true,
      })
    ).status,
  ).toBe(409);
  expect(
    (await admin.call('PUT', foreign + '/' + target, { enabled: false, confirmed: true })).status,
  ).toBe(404);
  expect(await read(target)).toEqual(before);
});

test('only an enabled deployment using a harness prevents its archive', async () => {
  const { harness, pair: next } = await channelPair(admin, project, 'Pinned harness');
  const api = await create('Pinned', 'api');
  const update = (input: object) =>
    admin.call('PUT', path + '/' + api, { ...input, confirmed: true });
  expect((await update(next)).status).toBe(200);
  const archive = () =>
    admin.call('POST', project + '/harness-configs/' + harness.configId + '/archive');
  expect((await archive()).status).toBe(409);
  expect((await update({ enabled: false })).status).toBe(200);
  expect((await archive()).status).toBe(201);
  expect(await update({ enabled: true })).toMatchObject({
    status: 409,
    body: {
      code: 'config_cannot_run',
      message: 'Choose an available harness config version in this project.',
    },
  });
});

test('signed-in Chat serves only the selected Chat deployment and retains its version after a switch', async () => {
  const deploymentId = await create('Support', 'chat');
  const api = await create('Support', 'api');
  const start = (body: object) => admin.call('POST', project + '/chats', body);
  expect((await start({ deploymentId: api })).status).toBe(404);
  const foreign = id.parse(
    (await admin.call('POST', '/api/projects', { name: 'Other Chat' })).body,
  );
  expect(
    (await admin.call('POST', '/api/projects/' + foreign.id + '/chats', { deploymentId })).status,
  ).toBe(404);
  expect((await start({ deploymentId, ...pair })).status).toBe(400);
  const { configVersionId, changes } = await read(deploymentId);
  const first = await start({ deploymentId });
  expect(first).toMatchObject({ status: 201, body: { deploymentId, configVersionId } });
  const conversation = project + '/chats/' + id.parse(first.body).id;
  const { pair: next } = await channelPair(admin, project, 'Support update');
  const switchTo = (input: object) =>
    admin.call('PUT', path + '/' + deploymentId, { ...input, confirmed: true });
  expect((await switchTo(next)).status).toBe(200);
  expect(await admin.call('POST', conversation + '/messages', { text: 'Continue' })).toMatchObject({
    status: 409,
    body: { code: 'deployment_changed' },
  });
  expect((await admin.call('GET', conversation)).body).toMatchObject({
    deploymentId,
    deploymentName: 'Support',
    configVersionId,
  });
  const second = await start({ deploymentId });
  expect(second).toMatchObject({ status: 201, body: { deploymentId, config: next } });
  expect((await switchTo({ restoreChangeId: changes[0]?.id })).status).toBe(200);
  expect((await admin.call('POST', conversation + '/messages', { text: 'Continue' })).status).toBe(
    202,
  );
  await admin.call('POST', conversation + '/end');
  await admin.call('POST', project + '/chats/' + id.parse(second.body).id + '/end');
});

test('disabling Chat blocks starts, sessions, messages and replay while preserving history and limits', async () => {
  const deploymentId = await create('Retention', 'chat');
  const other = await create('Independent', 'chat');
  const chats = project + '/chats';
  const start = (body: object) => admin.call('POST', chats, body);
  const update = (body: object, tail = '') =>
    admin.call('PUT', path + '/' + deploymentId + tail, { ...body, confirmed: true });
  const open = async (deploymentId: string) => id.parse((await start({ deploymentId })).body).id;
  const first = await open(deploymentId);
  const second = await open(deploymentId);
  const message = (id: string) =>
    admin.call('POST', chats + '/' + id + '/messages', { text: 'Hello' });
  await update({ callsPerMinute: 1, dailySpendUsd: 1 }, '/limits');
  expect((await message(first)).status).toBe(202);
  const before = await admin.call('GET', chats + '/' + first);
  await update({ enabled: false });
  const blocked = { status: 409, body: { code: 'deployment_disabled' } };
  expect(await start({ deploymentId })).toMatchObject(blocked);
  expect(await start({ deploymentId, replayOf: first })).toMatchObject(blocked);
  expect(await message(second)).toMatchObject(blocked);
  expect(await admin.call('POST', chats + '/' + second + '/sessions')).toMatchObject(blocked);
  expect(await admin.call('GET', chats + '/' + first)).toEqual(before);
  expect((await start({ deploymentId: other, replayOf: first })).status).toBe(404);
  expect((await start({ ...pair, replayOf: first })).status).toBe(404);
  const independent = await open(other);
  expect((await message(independent)).status).toBe(202);
  await update({ enabled: true });
  expect(await message(second)).toMatchObject({
    status: 429,
    body: { code: 'calls_per_minute_reached' },
  });
  await update({ callsPerMinute: 2, dailySpendUsd: 1 }, '/limits');
  expect((await message(second)).status).toBe(202);
  for (const chat of [first, second, independent])
    await admin.call('POST', chats + '/' + chat + '/end');
});

test('Chat choices include paused deployments and omit API access and management data', async () => {
  const deploymentId = await create('Visible', 'chat');
  const api = await create('Hidden', 'api');
  await admin.call('PUT', path + '/' + deploymentId, { enabled: false, confirmed: true });
  const answer = await admin.call('GET', project + '/chat-options');
  const options = z
    .object({ deployments: z.array(z.looseObject({ id: z.guid() })) })
    .parse(answer.body);
  expect(options.deployments.find((d) => d.id === deploymentId)).toEqual({
    id: deploymentId,
    name: 'Visible',
    configVersionId: (await read(deploymentId)).configVersionId,
    ...pair,
    configName: 'Desk v1 / Desk v1',
    enabled: false,
  });
  expect(options.deployments.some((d) => d.id === api)).toBe(false);
});

test('parallel messages use the last place once and dashboard usage follows the deployment through a restore', async () => {
  const chat = await create('Returns', 'chat');
  const api = await create('Returns', 'api');
  const original = (await read(chat)).changes[0]?.id;
  const change = (body: object, tail = '') =>
    admin.call('PUT', path + '/' + chat + tail, { ...body, confirmed: true });
  await change({ callsPerMinute: 1, dailySpendUsd: 1 }, '/limits');
  const open = async (body: object) =>
    project + '/chats/' + id.parse((await admin.call('POST', project + '/chats', body)).body).id;
  const first = await open({ deploymentId: chat });
  const second = await open({ deploymentId: chat });
  const privateChat = await open(pair);
  const send = (chat: string) => admin.call('POST', chat + '/messages', { text: 'Order detail' });
  const replies = await Promise.all([send(first), send(second)]);
  expect(replies.map((r) => r.status).sort()).toEqual([202, 429]);
  expect((await send(privateChat)).status).toBe(202);
  await change({ enabled: false });
  await change((await channelPair(admin, project, 'Returns revision')).pair);
  await change({ restoreChangeId: original });
  const answer = await admin.call('GET', project + '/dashboard');
  expect(answer.status).toBe(200);
  const usage = dashboardSchema.parse(answer.body).deployments;
  expect(usage.find((d) => d.id === chat)).toMatchObject({
    id: chat,
    name: 'Returns',
    channel: 'chat',
    enabled: false,
    configVersionId: (await read(chat)).configVersionId,
    calls: 1,
    chats: 2,
    spentTodayUsd: 0,
    unknownReplies: 0,
    callsPerMinute: 1,
  });
  expect(usage.find((d) => d.id === api)).toMatchObject({
    id: api,
    name: 'Returns',
    channel: 'api',
    enabled: true,
    configVersionId: (await read(api)).configVersionId,
    calls: 0,
    chats: 0,
    spentTodayUsd: 0,
    unknownReplies: 0,
  });
  expect(JSON.stringify(answer.body)).not.toContain('Order detail');
  await change({ enabled: true });
  expect((await send(replies[0].status === 429 ? first : second)).status).toBe(429);
  for (const path of [first, second, privateChat]) await admin.call('POST', path + '/end');
});

test('a model call of today counts towards today’s spend when its reply was admitted yesterday', async () => {
  const deploymentId = await create('Around midnight', 'chat');
  const chat = id.parse((await admin.call('POST', project + '/chats', { deploymentId })).body).id;
  await admin.call('POST', project + '/chats/' + chat + '/messages', { text: 'Currency?' });
  // Nothing answers here, so the calls go past the API: see Test seams in docs/agents/workflow.md.
  const database = new Database(platform.settings());
  try {
    const { id: replyId } = await database.chatReply.findFirstOrThrow({
      where: { session: { chatId: chat } },
    });
    const today = new Date();
    const yesterday = new Date(today.getTime() - 86_400_000);
    await database.chatReply.update({
      where: { id: replyId },
      data: { createdAt: yesterday },
    });
    await database.chatTraceEvent.createMany({
      data: [
        { replyId, position: 1, event: { time: yesterday.toISOString() } },
        { replyId, position: 2, event: { time: today.toISOString() } },
      ],
    });
    const call = {
      replyId,
      purpose: 'chat',
      modelAskedFor: 'gpt-6-luna',
      durationMs: 1,
      rateLimitWaitMs: 0,
      retries: 0,
      ending: 'answered',
    };
    await database.chatModelCall.createMany({
      data: [
        { ...call, position: 1, costUsd: 0.5 },
        { ...call, position: 2, costUsd: 0.25 },
      ],
    });
  } finally {
    await database.$disconnect();
  }
  const { deployments } = dashboardSchema.parse(
    (await admin.call('GET', project + '/dashboard')).body,
  );
  expect(deployments.find((d) => d.id === deploymentId)).toMatchObject({ spentTodayUsd: 0.25 });
});

test('a decision maker deploys without editing, while a reviewer chats privately without reading instructions', async () => {
  const { pair: choice } = await channelPair(admin, project, 'Approvals', 'hermes', {
    instructions: 'Use the private procedure.',
  });
  const reviewer = new Visitor(origin);
  const decider = new Visitor(origin);
  await reviewer.signIn('reviewer@test.example', password);
  await decider.signIn('decision-maker@test.example', password);
  const request = { name: 'Approvals', channel: 'chat', ...choice, enabled: true, confirmed: true };
  expect((await reviewer.call('POST', path, request)).status).toBe(403);
  expect((await decider.call('POST', project + '/model-configs', {})).status).toBe(403);
  const live = await decider.call('POST', path, request);
  expect(live.status).toBe(201);
  expect((await reviewer.call('GET', path)).status).toBe(403);
  const chats = project + '/chats';
  for (const body of [choice, { deploymentId: id.parse(live.body).id }]) {
    const chat = await reviewer.call('POST', chats, body);
    expect(chat).toMatchObject({ status: 201, body: { config: choice } });
    const conversation = chats + '/' + id.parse(chat.body).id;
    for (const url of [chats, conversation, project + '/chat-options'])
      expect(JSON.stringify((await reviewer.call('GET', url)).body)).not.toContain(
        'private procedure',
      );
    await reviewer.call('POST', conversation + '/end');
  }
});

test('the release preview excludes inactive skill pins from the settings to be served', async () => {
  const skill = await admin.call('POST', project + '/skills', {
    reason: 'Explain approvals',
    files: [
      {
        path: 'SKILL.md',
        content:
          '---\nname: approvals\ndescription: Explain approvals\n---\nAsk for the original receipt.',
      },
    ],
  });
  const { versionId } = z.object({ versionId: z.guid() }).parse(skill.body);
  const { harness } = await channelPair(admin, project, 'Inactive skill');
  const version = await admin.call(
    'POST',
    project + '/harness-configs/' + harness.configId + '/versions',
    {
      baseVersionId: harness.versionId,
      harnessBuildId: harness.harnessBuildId,
      reason: 'Use instructions only',
      settings: {
        ...harness.settings,
        skills: 'off',
        skillVersionIds: [versionId],
        instructions: 'Ask for a receipt.',
      },
    },
  );
  const selected = {
    ...pair,
    harnessConfigVersionId: z.object({ versionId: z.guid() }).parse(version.body).versionId,
  };
  const preview = await admin.call('POST', path + '/preview', selected);
  expect(preview).toMatchObject({
    status: 201,
    body: {
      ...selected,
      harnessSettings: { instructions: 'Ask for a receipt.', skills: 'off', skillVersionIds: [] },
    },
  });
});
