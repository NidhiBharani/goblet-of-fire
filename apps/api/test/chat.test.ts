import { modelSchema } from '../src/models/models.schema.js';
import { scriptHarness } from './platform.js';
import { readFirstHarness } from '../src/setup/harness-folder.js';
import { harnessesFolder } from './platform.js';
import { containsRow } from './contains-row.js';
import { dashboardSchema } from '../src/reports/dashboard.schema.js';
import { projectBudgetSchema } from '../src/experiments/options.schema.js';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { type ConfigPair } from '../src/configs/config.schema.js';
import { makeDraft } from './experiment-drafts.js';
import { channelPair } from './channel-pair.js';
import { WholePlatform } from './whole-platform.js';
import { type Visitor } from './platform.js';
import { readMail } from './inbox.js';

const numberValue: unknown = expect.any(Number),
  arrayValue: unknown = expect.any(Array),
  stringValue: unknown = expect.any(String),
  toolsWithCall: unknown = expect.arrayContaining([expect.objectContaining({ type: 'tool_call' })]);
let platform: WholePlatform;
let root: string;
let apiDeploymentId: string;
let admin: Visitor;
let apiControls: string;
let api: string;
let saved: ConfigPair;
let savedEntry: string;
let house: ConfigPair;
let chatDeploymentId: string;
const id = z.object({ id: z.string() });
const conversation = id.extend({
  state: z.string(),
  sessions: z.array(
    z.object({
      replies: z.array(id.extend({ reply: z.string().nullable(), files: z.array(z.unknown()) })),
    }),
  ),
});
beforeAll(async () => {
  platform = await WholePlatform.start();
  admin = platform.admin;
  root = '/api/projects/' + platform.project;
  const script = scriptHarness().manifest;
  const first = readFirstHarness(harnessesFolder).manifest;
  const setup = await channelPair(admin, root, 'Tools release', script.name, {}, script.version);
  saved = setup.pair;
  savedEntry = setup.model.modelEntryId;
  house = (
    await channelPair(
      admin,
      root,
      'Memory release',
      first.name,
      { memoryMode: 'on' },
      first.version,
    )
  ).pair;
  const chat = await admin.call('POST', root + '/deployments', {
    name: 'Chat support',
    channel: 'chat',
    ...saved,
    enabled: true,
    confirmed: true,
  });
  chatDeploymentId = id.parse(chat.body).id;
  const deployed = await admin.call('POST', root + '/deployments', {
    name: 'Order service',
    channel: 'api',
    ...saved,
    enabled: true,
    confirmed: true,
  });
  apiDeploymentId = id.parse(deployed.body).id;
  apiControls = root + '/deployments/' + apiDeploymentId;
  api =
    'http://' + (await platform.address('api', 3000)) + '/api/v1/deployments/' + apiDeploymentId;
});
afterAll(async () => {
  await platform.stop();
});

async function chatSpend() {
  const budget = projectBudgetSchema.parse((await admin.call('GET', root + '/budget')).body);
  return budget.byPurpose.find((p) => p.purpose === 'chat')?.spentUsd ?? 0;
}
async function chatLimits(callsPerMinute: number, dailySpendUsd: number) {
  const result = await admin.call('PUT', root + '/deployments/' + chatDeploymentId + '/limits', {
    callsPerMinute,
    dailySpendUsd,
    confirmed: true,
  });
  expect(result.status).toBe(200);
}
async function start(input: object = {}, who = admin) {
  const result = await who.call('POST', root + '/chats', {
    deploymentId: chatDeploymentId,
    ...input,
  });
  expect(result).toMatchObject({
    status: 201,
    body: { deploymentId: chatDeploymentId, config: saved },
  });
  return root + '/chats/' + id.parse(result.body).id;
}
async function playground(input: object, who = admin) {
  const result = await who.call('POST', root + '/chats', input);
  expect(result.status).toBe(201);
  expect(result.body).toMatchObject({ deploymentId: null });
  return root + '/chats/' + id.parse(result.body).id;
}
async function ready(path: string, who = admin) {
  const read = async () => conversation.parse((await who.call('GET', path)).body);
  await expect.poll(async () => (await read()).state, { timeout: 60000 }).toBe('ready');
  return read();
}
async function message(path: string, text: string, who = admin) {
  const result = await who.call('POST', path + '/messages', { text });
  expect(result.status).toBe(202);
  const { replyId } = z.object({ replyId: z.string() }).parse(result.body);
  await ready(path, who);
  return path + '/replies/' + replyId + '/details';
}
async function issue(details: boolean) {
  const row = await admin.call('POST', apiControls + '/api-keys', { name: 'App', details });
  return id.extend({ key: z.string() }).parse(row.body);
}
async function send(key: string, input: object = {}, url = api) {
  const response = await fetch(url + '/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({ message: '[canned-model: chat-turns]', ...input }),
  });
  const body: unknown = await response.json();
  return { status: response.status, body, retry: response.headers.get('Retry-After') };
}
async function updateApi(input: object, tail = '') {
  const update = await admin.call('PUT', apiControls + tail, { ...input, confirmed: true });
  expect(update.status).toBe(200);
}
const close = (path: string) => admin.call('POST', path + '/end');

test('the config API returns its error format even when JSON parsing fails', async () => {
  for (const [body, status, code] of [
    ['{"message":', 400, 'invalid_json'],
    [JSON.stringify({ message: 'a'.repeat(110000) }), 413, 'body_too_large'],
  ] as const) {
    const response = await fetch(api + '/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: { code, message: stringValue } });
  }
});

test('chat prices stay pinned and priced calls alone reach the daily spend limit', async () => {
  const model = '/api/model-entries/' + savedEntry;
  const first = (await admin.call('GET', root + '/deployments')).body;
  const release = z
    .array(id.extend({ changes: z.array(z.object({ id: z.int() })) }))
    .parse(first)
    .find((d) => d.id === chatDeploymentId);
  const restoreChangeId = release?.changes[0]?.id;
  const switchTo = async (body: object) => {
    expect(
      (
        await admin.call('PUT', root + '/deployments/' + chatDeploymentId, {
          ...body,
          confirmed: true,
        })
      ).status,
    ).toBe(200);
  };
  const pinPrice = async (name: string) => {
    const { model } = await channelPair(admin, root, name);
    await switchTo({ ...saved, modelConfigVersionId: model.versionId });
  };
  const version = async () =>
    modelSchema.parse((await admin.call('GET', model)).body).currentVersion;
  const original = await version();
  const set = async (content: typeof original.content) => {
    expect(
      (
        await admin.call('POST', model + '/versions', {
          baseVersionId: (await version()).id,
          content,
          reason: 'Chat prices',
        })
      ).status,
    ).toBe(201);
  };
  const prices = (inputPricePerMillion: number, outputPricePerMillion: number) =>
    set({
      ...original.content,
      inputPricePerMillion,
      outputPricePerMillion,
      priceDate: '2026-12-01',
    });
  const limit = (dailySpendUsd: number) => chatLimits(20, dailySpendUsd);
  const plant = '[canned-model: ' + scriptHarness().manifest.name + '-plant]';
  const ask = () => admin.call('POST', root + '/chats', { deploymentId: chatDeploymentId });
  const priced = async () => root + '/chats/' + id.parse((await ask()).body).id;
  try {
    await prices(100, 250);
    await pinPrice('Metered');
    // A catalog edit alone must leave the deployment on its original price.
    await prices(0, 0);
    await limit(0.22);
    const path = await priced();
    const details = await message(path, plant);
    await close(path);
    // 2,100 input tokens at $100 and 40 output tokens at $250 per million.
    expect(await chatSpend()).toBeCloseTo(0.22);
    expect(await ask()).toMatchObject({
      status: 429,
      body: { code: 'daily_spend_reached' },
    });
    await limit(2);
    await pinPrice('Free');
    const free = await priced();
    const freeDetails = await message(free, plant);
    await close(free);
    expect((await admin.call('GET', freeDetails)).body).toMatchObject({ cost: 0, tokens: 2140 });
    expect((await admin.call('GET', details)).body).toMatchObject({ cost: 0.22 });
    expect(await chatSpend()).toBeCloseTo(0.22);
    const budget = projectBudgetSchema.parse((await admin.call('GET', root + '/budget')).body);
    expect(budget.byPurpose).toContainEqual({
      purpose: 'chat',
      spentUsd: 0.22,
      unknownPriceCalls: 0,
    });
  } finally {
    await limit(2);
    await set(original.content);
    await switchTo({ restoreChangeId });
  }
});

test('saved and unsaved Playground conversations have isolated workspaces, private replies and replayable sessions', async () => {
  const budget = async () =>
    projectBudgetSchema.parse((await admin.call('GET', root + '/budget')).body);
  const cost = async () =>
    (await budget()).byPurpose.find((p) => p.purpose === 'playground')?.spentUsd ?? 0;
  const before = await cost();
  const a = await playground(saved);
  const setup = { ...saved, overrides: { stepBudget: 19 } };
  const b = await playground(setup);
  const details = await message(a, '[canned-model: ' + scriptHarness().manifest.name + '-plant]');
  expect((await admin.call('GET', details)).body).toMatchObject({
    seconds: numberValue,
    tokens: 2140,
    cost: null,
    tools: toolsWithCall,
  });
  expect(JSON.stringify((await admin.call('GET', a)).body)).toContain('planted.txt');
  await message(b, '[canned-model: chat-turns]');
  await message(b, 'Continue');
  expect((await ready(b)).sessions[0]?.replies[1]?.reply).toBe('Second reply.');
  expect(JSON.stringify((await admin.call('GET', b)).body)).not.toContain('planted.txt');
  expect((await platform.engineer.call('GET', a)).status).toBe(404);
  expect((await platform.engineer.call('GET', details)).status).toBe(404);
  await admin.call('POST', a + '/sessions');
  await message(a, 'Start fresh');
  expect((await ready(a)).sessions[1]?.replies).toMatchObject([
    { reply: 'The total is 42.', files: [] },
  ]);
  const replay = await playground({ ...saved, replayOf: (await ready(b)).id });
  expect((await ready(replay)).sessions[0]?.replies.map((r) => r.reply)).toEqual([
    'First reply.',
    'Second reply.',
  ]);
  await Promise.all([a, b, replay].map(close));
  expect(await admin.call('POST', a + '/messages', { text: 'Next' })).toMatchObject({
    status: 409,
    body: { code: 'chat_ended' },
  });
  await platform.waitUntilClean();
  // Only the first turn of chat-turns has a reported cost, once on each conversation.
  expect((await cost()) - before).toBeCloseTo(0.2);
});

test('a reviewer can chat without seeing details or credentials on any route', async () => {
  const who = await platform.reviewer();
  const path = await playground(saved, who);
  const secret = 'sk-' + randomUUID();
  const code = 'function f(token: string) { return token == null; } // The bearer of news';
  const details = await message(path, code + ' ' + secret, who);
  expect(JSON.stringify((await who.call('GET', path)).body)).toContain(code + ' [removed]');
  expect((await who.call('GET', details)).status).toBe(403);
  for (const url of [path, root + '/chats', root + '/chat-options']) {
    const body = JSON.stringify((await who.call('GET', url)).body);
    expect(body).not.toContain(secret);
    expect(body).not.toMatch(/"(steps|usage|cost|tokens|seconds|events|calls|memory_files)":/);
  }
  expect((await who.call('GET', path + '/progress')).status).toBe(200);
  expect((await who.call('POST', path + '/sessions')).status).toBe(201);
  await who.call('POST', path + '/end');
});

test('API version changes and restores keep Chat and open application sessions separate', async () => {
  const app = await issue(false);
  const second = await issue(false);
  const selected = z
    .array(id.extend({ changes: z.array(z.object({ id: z.int() })) }))
    .parse((await admin.call('GET', root + '/deployments')).body)
    .find((d) => d.id === apiDeploymentId);
  const restoreChangeId = selected?.changes[0]?.id;
  expect(await platform.keyHashes(apiDeploymentId)).toContainEqual({
    hash: createHash('sha256').update(app.key).digest('hex'),
  });
  expect((await send('')).status).toBe(401);
  expect((await send(randomUUID())).status).toBe(401);
  const first = await send(app.key, { session: 'repeat' });
  expect(first.body).toMatchObject({
    reply: 'First reply.',
    config: { name: 'Tools release v1 / Tools release v1', ...saved },
  });
  expect(first.body).not.toHaveProperty('steps');
  expect(first.body).not.toHaveProperty('usage');
  expect((await send(second.key, { session: 'repeat' })).body).toMatchObject({
    reply: 'First reply.',
  });
  expect(await send(app.key, { session: 'repeat', config: 'house-config@1' })).toMatchObject({
    status: 422,
    body: { error: { code: 'config_override' } },
  });
  expect((await send(app.key, { session: 'repeat', message: 'Continue' })).body).toMatchObject({
    reply: 'Second reply.',
  });
  await updateApi(house);
  const mail = 'http://' + (await platform.address('mailpit', 8025));
  for (const role of ['engineer', 'decision-maker']) {
    const latest = () => readMail(mail, role + '@test.example', 'Live config changed');
    await expect.poll(latest, { timeout: 20000 }).toContain('Memory release v1');
    const notice = await latest();
    expect(notice).toContain('API · Order service');
    expect(notice).not.toContain('Chat and the API');
    expect(notice).toContain('/api-deployments?deployment=' + apiDeploymentId);
  }
  expect(await send(app.key, { session: 'repeat' })).toMatchObject({
    status: 409,
    body: { error: { code: 'deployment_changed' } },
  });
  expect((await send(app.key)).body).toMatchObject({
    reply: 'First reply.',
    config: { name: 'Memory release v1 / Memory release v1', ...house },
  });
  const chat = await start();
  await close(chat);
  await updateApi({ restoreChangeId });
  await admin.call('DELETE', apiControls + '/api-keys/' + second.id);
  expect((await send(second.key)).status).toBe(401);
  expect((await send(app.key, { session: 'repeat', message: 'Next' })).body).toMatchObject({
    reply: 'Third reply.',
    config: { name: 'Tools release v1 / Tools release v1', ...saved },
  });
  expect((await admin.call('GET', '/api/activity?action=config_made_live')).body).toMatchObject({
    entries: containsRow({ action: 'config_made_live' }),
  });
  await admin.call('DELETE', apiControls + '/api-keys/' + app.id);
  expect((await send(app.key)).status).toBe(401);
  await platform.waitUntilClean();
});

test('a details key gets steps, usage and private files while API limits leave Chat and trials alone', async () => {
  const app = await issue(true);
  const other = await issue(false);
  const apiUsage = async () =>
    dashboardSchema
      .parse((await admin.call('GET', root + '/dashboard')).body)
      .deployments.find((d) => d.id === apiDeploymentId);
  const before = await apiUsage();
  const result = await send(app.key, {
    message: '[canned-model: ' + scriptHarness().manifest.name + '-plant]',
  });
  expect(result.body).toMatchObject({
    files: ['planted.txt'],
    steps: arrayValue,
    usage: { cost: null, tokens: 2140 },
  });
  const { session } = z.object({ session: z.string() }).parse(result.body);
  const readFile = (key: string, url = api) =>
    fetch(url + '/sessions/' + session + '/files/planted.txt', {
      headers: { Authorization: 'Bearer ' + key },
    });
  expect(await (await readFile(app.key)).text()).toBe('planted in the workspace\n');
  expect((await readFile(other.key)).status).toBe(404);
  expect((await readFile(app.key, api.replace(apiDeploymentId, chatDeploymentId))).status).toBe(
    401,
  );
  expect(await send(app.key, { session: 'limits' })).toMatchObject({
    status: 200,
    body: { reply: 'First reply.', usage: { cost: 0.1 } },
  });
  const current = await apiUsage();
  expect(current?.spentTodayUsd).toBeCloseTo((before?.spentTodayUsd ?? 0) + 0.1);
  expect(current?.unknownReplies).toBe((before?.unknownReplies ?? 0) + 1);
  expect(current?.calls).toBe((before?.calls ?? 0) + 2);
  const trial = await platform.startTrial('Order total');
  for (const [callsPerMinute, dailySpendUsd, code] of [
    [1, 2, 'calls_per_minute_reached'],
    [20, 0.01, 'daily_spend_reached'],
  ] as const) {
    await updateApi({ callsPerMinute, dailySpendUsd }, '/limits');
    const refused = await send(app.key, { session: 'limits', message: 'Next' });
    expect(refused).toMatchObject({ status: 429, body: { error: { code } } });
    if (callsPerMinute === 1) expect(Number(refused.retry)).toBeGreaterThan(0);
  }
  const chat = await start();
  await message(chat, '[canned-model: chat-turns]');
  await close(chat);
  expect((await platform.waitForEnd(trial)).result).toBe('passed');
  await updateApi({ callsPerMinute: 20, dailySpendUsd: 20 }, '/limits');
  await updateApi({ enabled: false });
  expect((await readFile(app.key)).status).toBe(200);
  await updateApi({ enabled: true });
  await admin.call('DELETE', apiControls + '/api-keys/' + app.id);
  expect((await readFile(app.key)).status).toBe(401);
});

test('a replay reserves every turn and stops when an earlier turn reaches daily spend', async () => {
  const old = await start();
  for (const text of ['[canned-model: chat-turns]', 'Continue', 'Go on']) await message(old, text);
  expect((await ready(old)).sessions[0]?.replies[2]?.reply).toBe('Third reply.');
  await close(old);
  const before = await chatSpend();
  const replay = { replayOf: old.split('/').at(-1) };
  await chatLimits(2, before + 0.05);
  expect(
    await admin.call('POST', root + '/chats', { deploymentId: chatDeploymentId, ...replay }),
  ).toMatchObject({
    status: 429,
    body: { code: 'calls_per_minute_reached' },
  });
  await chatLimits(20, before + 0.05);
  const path = await start(replay);
  const read = async () => (await admin.call('GET', path)).body;
  await expect.poll(read, { timeout: 60000 }).toMatchObject({
    state: 'ended',
    reason: 'Daily spend limit reached',
    sessions: [
      {
        replies: [
          { reply: 'First reply.', failed: false },
          { reply: null, failed: true },
          { reply: null, failed: true },
        ],
      },
    ],
  });
  await chatLimits(20, 20);
});

test('the project budget covers chat and keyed calls including new replies', async () => {
  const key = await issue(false);
  const chat = await start();
  await ready(chat);
  const read = async () =>
    projectBudgetSchema.parse((await admin.call('GET', root + '/budget')).body);
  const before = await read();
  await message(chat, '[canned-model: chat-turns]');
  expect((await send(key.key)).status).toBe(200);
  const after = await read();
  for (const purpose of ['chat', 'api_call']) {
    const cost = (b: typeof before) =>
      b.byPurpose.find((p) => p.purpose === purpose)?.spentUsd ?? 0;
    expect(cost(after) - cost(before)).toBeCloseTo(0.1);
  }
  const set = (amountUsd: number | null) => admin.call('PUT', root + '/budget', { amountUsd });
  try {
    await set(0);
    expect(await admin.call('POST', root + '/chats', saved)).toMatchObject({
      status: 409,
      body: { code: 'project_budget' },
    });
    expect((await send(key.key)).body).toMatchObject({ error: { code: 'project_budget' } });
    expect((await admin.call('POST', chat + '/messages', { text: 'Hello' })).status).toBe(409);
    expect(
      (await admin.call('POST', root + '/chats', { deploymentId: chatDeploymentId })).status,
    ).toBe(409);
  } finally {
    await set(null);
    await close(chat);
  }
});

test('the fifth concurrent chat is refused until a place opens', async () => {
  const paths = await Promise.all(Array.from({ length: 4 }, () => start()));
  expect(
    await admin.call('POST', root + '/chats', { deploymentId: chatDeploymentId }),
  ).toMatchObject({
    status: 503,
    body: { code: 'chats_busy' },
  });
  await Promise.all(paths.map(close));
  await close(await start({}));
});

test('Playground settings cannot serve as a deployment version', async () => {
  const setup = { ...saved, overrides: { stepBudget: 19 } };
  const path = await playground(setup);
  const configVersionId = (await ready(path)).id;
  const create = (body: object) =>
    admin.call('POST', root + '/deployments', {
      name: 'Unsaved',
      channel: 'chat',
      enabled: true,
      confirmed: true,
      ...body,
    });
  expect((await create({ setup })).status).toBe(400);
  expect((await create(setup)).status).toBe(400);
  expect((await create({ configVersionId })).status).toBe(400);
  await close(path);
});

const slow = '[canned-model: chat-in-progress]';
async function apiSpend() {
  const budget = projectBudgetSchema.parse((await admin.call('GET', root + '/budget')).body);
  return budget.byPurpose.find((p) => p.purpose === 'api_call')?.spentUsd ?? 0;
}

// Synchronize on the second model call. The first has already cost $0.10.
async function duringReply(chatId?: string) {
  const path = chatId ? '/attempts/' + chatId : '/rate-limits';
  const script = `fetch(process.env.GATEWAY_CONTROL_URL + ${JSON.stringify(path)})
    .then(r => r.json()).then(r => console.log(Boolean(r.models?.length || r.steps === 2)))`;
  await expect.poll(() => platform.runIn('orchestrator', script), { timeout: 60000 }).toBe('true');
}

test('disabling the API stops follow-ups while an accepted reply completes on its selected version', async () => {
  const app = await issue(false);
  const before = await apiSpend();
  const session = 'in-progress';
  const reply = send(app.key, { session, message: slow });
  await duringReply();
  try {
    await updateApi({ enabled: false });
    for (const request of [{ session }, {}]) {
      expect(await send(app.key, request)).toMatchObject({
        status: 409,
        body: { error: { code: 'deployment_disabled' } },
      });
    }
    await updateApi(house);
    expect(await reply).toMatchObject({
      status: 200,
      body: { reply: 'Done.', config: { name: 'Tools release v1 / Tools release v1', ...saved } },
    });
    expect(await apiSpend()).toBeCloseTo(before + 0.1);
  } finally {
    await updateApi(saved);
    await updateApi({ enabled: true });
    await admin.call('DELETE', apiControls + '/api-keys/' + app.id);
  }
});

test('revoking a key as a session starts leaves no active session', async () => {
  const app = await issue(false);
  const [reply, revoke] = await Promise.all([
    send(app.key, { session: 'admission', message: slow }),
    admin.call('DELETE', apiControls + '/api-keys/' + app.id),
  ]);
  expect(revoke.status).toBe(200);
  expect([401, 502]).toContain(reply.status);
  expect((await send(app.key, { session: 'admission' })).status).toBe(401);
  await platform.waitUntilClean();
});

test('revoking a key during a reply keeps its spend and refuses the next call', async () => {
  const app = await issue(false);
  const before = await apiSpend();
  const reply = send(app.key, { message: slow });
  await duringReply();
  await admin.call('DELETE', apiControls + '/api-keys/' + app.id);
  expect(await reply).toMatchObject({ status: 502, body: { error: { code: 'reply_failed' } } });
  expect((await send(app.key)).status).toBe(401);
  await expect.poll(apiSpend, { timeout: 20000 }).toBeCloseTo(before + 0.1);
});

test('a paused deployment finishes an accepted reply and the reviewer retains private history', async () => {
  const who = await platform.reviewer();
  const path = await start({}, who);
  const enable = async (enabled: boolean) => {
    const result = await admin.call('PUT', root + '/deployments/' + chatDeploymentId, {
      enabled,
      confirmed: true,
    });
    expect(result.status).toBe(200);
  };
  const send = (text: string) => who.call('POST', path + '/messages', { text });
  try {
    expect((await send('[canned-model: chat-turns]')).status).toBe(202);
    await enable(false);
    const first = (await ready(path, who)).sessions[0]?.replies[0];
    expect(first?.reply).toBe('First reply.');
    expect(
      (await who.call('GET', path + '/replies/' + String(first?.id) + '/details')).status,
    ).toBe(403);
    expect((await admin.call('GET', path)).status).toBe(404);
    expect(await send('Continue')).toMatchObject({
      status: 409,
      body: { code: 'deployment_disabled' },
    });
    await enable(true);
    await message(path, 'Continue', who);
    expect((await ready(path, who)).sessions[0]?.replies[1]?.reply).toBe('Second reply.');
  } finally {
    await enable(true);
    await who.call('POST', path + '/end');
  }
});

for (const interrupt of ['End', 'Restart']) {
  test(interrupt + ' during a reply marks it failed and keeps its spend', async () => {
    const before = await chatSpend();
    const path = await start();
    const { id } = await ready(path);
    const ask = () => admin.call('POST', path + '/messages', { text: slow });
    expect((await ask()).status).toBe(202);
    await duringReply(id);
    expect(await ask()).toMatchObject({ status: 409, body: { code: 'reply_going' } });
    if (interrupt === 'End') {
      await close(path);
      await platform.runTrial('Order total');
    } else {
      await platform.compose('restart', 'orchestrator');
    }
    await expect
      .poll(async () => (await admin.call('GET', path)).body, { timeout: 60000 })
      .toMatchObject({
        state: 'ended',
        reason: interrupt === 'End' ? 'Ended by owner' : 'Orchestrator restarted',
        sessions: [{ replies: [{ failed: true, reply: null }] }],
      });
    expect(await chatSpend()).toBeCloseTo(before + 0.1);
  });
}

test('memory survives a new session in its chat alone, and restart and idle timeout release resources', async () => {
  const path = await playground(house);
  await message(
    path,
    '[canned-model: ' + readFirstHarness(harnessesFolder).manifest.name + '-save-reference]',
  );
  await admin.call('POST', path + '/sessions');
  const details = await message(path, 'Read memory');
  expect(JSON.stringify((await admin.call('GET', details)).body)).toContain('Reference is blue.');
  const other = await playground(house);
  const isolated = await message(other, 'Read memory');
  expect(JSON.stringify((await admin.call('GET', isolated)).body)).not.toContain(
    'Reference is blue.',
  );
  await platform.restart({ CHAT_IDLE_MINUTES: '0.05' });
  admin = platform.admin;
  await platform.waitUntilClean();
  expect((await admin.call('GET', path)).body).toMatchObject({
    state: 'ended',
    sessions: [{ replies: [{ reply: 'Saved.' }] }, { replies: [{ reply: 'The total is 42.' }] }],
  });
  const idle = await playground(saved);
  await expect
    .poll(async () => (await admin.call('GET', idle)).body, { timeout: 20000 })
    .toMatchObject({ state: 'ended', reason: 'Idle timeout' });
  await platform.waitUntilClean();
});

test('deployment evidence follows the exact settings that ran, including private overrides', async () => {
  const address = await makeDraft(
    admin,
    platform.project,
    { main: ['Order total'], compared: [] },
    'Short budgets',
  );
  const matrix = await admin.call('POST', address + '/matrix', {
    modelConfigVersionIds: [saved.modelConfigVersionId],
    harnessConfigVersionIds: [saved.harnessConfigVersionId],
    settings: { stepBudget: [6, 7] },
  });
  expect(matrix.status).toBe(201);
  const {
    matrix: { cells },
  } = z
    .object({ matrix: z.object({ cells: z.array(z.object({ configVersionId: z.guid() })) }) })
    .parse(matrix.body);
  const preview = async (input: ConfigPair) =>
    (await admin.call('POST', root + '/deployments/preview', input)).body;
  const { harness } = await channelPair(
    admin,
    root,
    'Evaluated setup',
    scriptHarness().manifest.name,
    {},
    scriptHarness().manifest.version,
  );
  const match = await admin.call(
    'POST',
    root + '/harness-configs/' + harness.configId + '/versions',
    {
      baseVersionId: harness.versionId,
      harnessBuildId: harness.harnessBuildId,
      reason: 'Allow six steps',
      settings: { ...harness.settings, stepBudget: 6 },
    },
  );
  const exact = {
    ...saved,
    harnessConfigVersionId: z.object({ versionId: z.guid() }).parse(match.body).versionId,
  };
  expect(await preview(exact)).toMatchObject({ evaluated: false, warnings: ['Not evaluated'] });
  expect((await admin.call('POST', address + '/start', { seed: 1 })).status).toBe(202);
  await expect
    .poll(() => preview(exact), { timeout: 60000 })
    .toMatchObject({ evaluated: true, warnings: [] });
  expect(await preview(saved)).toMatchObject({ evaluated: false, warnings: ['Not evaluated'] });
  for (const { configVersionId } of cells) {
    expect((await admin.call('POST', root + '/chats', { configVersionId })).status).toBe(400);
    expect(
      (await admin.call('PUT', apiControls, { configVersionId, confirmed: true })).status,
    ).toBe(400);
  }
  await platform.waitUntilClean();
});

test('a locked option and a refused deployment switch give the same reason', async () => {
  await admin.call('POST', '/api/model-entries/' + savedEntry + '/disable', {});
  const preview = await admin.call('POST', root + '/chat-options', saved);
  const reason = z.object({ message: z.string() }).parse(preview.body).message;
  expect(reason).toContain('disabled');
  expect(
    await admin.call('POST', root + '/chats', { deploymentId: chatDeploymentId }),
  ).toMatchObject({ status: 409, body: { code: 'config_cannot_run', message: reason } });
  expect(
    await admin.call('PUT', root + '/deployments/' + chatDeploymentId, {
      ...house,
      confirmed: true,
    }),
  ).toMatchObject({
    status: 409,
    body: { code: 'config_cannot_run', message: reason },
  });
});

test('Playground replay stops before the next turn when its selected harness is archived', async () => {
  const manifest = scriptHarness().manifest;
  const { pair, harness } = await channelPair(
    admin,
    root,
    'Private replay',
    manifest.name,
    {},
    manifest.version,
  );
  const original = await playground(saved);
  await message(original, '[canned-model: chat-turns]');
  await message(original, 'Continue');
  await close(original);
  const before = (await admin.call('GET', original)).body;
  const replay = await playground({
    ...pair,
    replayOf: id.parse(before).id,
    overrides: { stepBudget: 12 },
  });
  const path = root + '/harness-configs/' + harness.configId;
  try {
    // Admission reserves the first reply only. The next one must check the same pair again.
    expect((await admin.call('POST', path + '/archive')).status).toBe(201);
    const read = async () => (await admin.call('GET', replay)).body;
    const reason: unknown = expect.stringMatching(/choose an available harness config version/i);
    await expect.poll(read, { timeout: 60000 }).toMatchObject({
      state: 'ended',
      reason,
      sessions: [
        {
          replies: [
            { reply: 'First reply.', failed: false },
            { reply: null, failed: true },
          ],
        },
      ],
    });
    expect((await admin.call('GET', original)).body).toEqual(before);
  } finally {
    await admin.call('POST', path + '/restore');
    await close(replay);
  }
});
