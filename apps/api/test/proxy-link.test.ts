import nock from 'nock';
import { z } from 'zod';
import { modelConfigVersionSchema } from '../src/configs/config.schema.js';
import { modelSchema } from '../src/models/models.schema.js';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createApp } from '../../canned-model/src/app.js';
import { sampleCatalogue } from '../../canned-model/src/models.controller.js';
import { startGateway, type Gateway } from '../../gateway/src/gateway.js';
import { readSettingsOrExit } from '../../gateway/src/settings.js';
import { sampleProject, newPassword, Platform, usePasswordLink, Visitor } from './platform.js';

const anyText: unknown = expect.any(String);
let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;
let gateway: Gateway;
let canned: NestExpressApplication;
let address: string;
const key = newPassword();
const catalogue = { ...sampleCatalogue(), key };
const gatewaySettings = readSettingsOrExit({ CONTROL_HOST: '127.0.0.1', CANNED_MODEL: '1' });
const secretsKey = newPassword();
beforeAll(async () => {
  canned = await createApp(
    [
      resolve(import.meta.dirname, '../../canned-model/scripts'),
      resolve(import.meta.dirname, 'model-scripts'),
    ],
    catalogue,
  );
  await canned.listen(0, '127.0.0.1');
  address = (await canned.getUrl()) + '/v1';
  gatewaySettings.upstream = { kind: 'canned_model', url: address };
  gateway = await startGateway(gatewaySettings, { chat: 0, control: 0 });
  platform = await Platform.start({
    GATEWAY_CONTROL_URL: 'http://127.0.0.1:' + String(gateway.controlPort),
    PROXY_LINK_URL: 'http://127.0.0.1:1/v1',
    PROXY_LINK_KEY: newPassword(),
    SECRETS_KEY: secretsKey,
  });
  const started = await platform.startApi();
  app = started.app;
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
});
afterAll(async () => {
  await app.close();
  await gateway.close();
  await canned.close();
  await platform.stop();
});

test('a saved proxy link wins over the environment, even after restart, and never answers the key', async () => {
  const path = '/api/proxy-link';
  const defaults = {
    timeoutSeconds: 1800,
    concurrency: 4,
    retries: 3,
    retryWaitSeconds: 1,
    rateLimitWaitSeconds: 240,
  };
  const limits = {
    timeoutSeconds: 90,
    concurrency: 2,
    retries: 0,
    retryWaitSeconds: 2,
    rateLimitWaitSeconds: 60,
  };
  for (const bad of [
    { concurrency: 0 },
    { concurrency: 2.5 },
    { timeoutSeconds: 0 },
    { retries: -1 },
  ]) {
    expect((await admin.call('PUT', path, { address, key, limits: bad })).status).toBe(400);
  }
  expect((await admin.call('GET', path)).body).toEqual({
    address: 'http://127.0.0.1:1/v1',
    source: 'env',
    defaults,
    limits: {},
    savedAt: null,
    keySet: true,
  });
  // A limits-only edit must continue to follow the environment after a restart.
  const envAddress = 'http://127.0.0.1:1/v1';
  expect((await admin.call('PUT', path, { address: envAddress, limits })).body).toMatchObject({
    source: 'env',
    limits,
  });
  expect((await admin.call('PUT', path, { address, limits })).status).toBe(400);
  const probe = async (body: object) => (await admin.call('POST', path + '/test', body)).body;
  expect(await probe({})).toMatchObject({ result: 'wrong_address' });
  expect(await probe({ address, key: newPassword() })).toMatchObject({ result: 'key_refused' });
  const models = catalogue.models.splice(0);
  expect(await probe({ address, key })).toMatchObject({ result: 'no_models', modelCount: 0 });
  catalogue.models.push(...models);
  const saved = await admin.call('PUT', path, { address, key, limits });
  expect(saved.body).toEqual({
    address,
    source: 'saved',
    defaults,
    limits,
    savedAt: anyText,
    keySet: true,
  });
  const control = gateway.controlPort;
  await gateway.close();
  gateway = await startGateway(gatewaySettings, { chat: 0, control });
  expect((await admin.call('GET', path)).body).toEqual(saved.body);
  expect((await admin.call('GET', '/api/status')).body).toMatchObject({ proxyLink: 'set' });
  expect(await probe({})).toMatchObject({ result: 'ok', modelCount: 4 });
  expect((await admin.call('PUT', path, { address, key })).body).toMatchObject({ limits });
  expect((await admin.call('PUT', path, { address, limits: {} })).status).toBe(200);
  expect((await admin.call('GET', path)).body).toEqual({
    address,
    defaults,
    source: 'saved',
    keySet: true,
    limits: {},
    savedAt: anyText,
  });
  const withoutKey = await platform.startApi({ env: { SECRETS_KEY: '' } });
  try {
    const visitor = new Visitor(withoutKey.origin);
    visitor.cookie = admin.cookie;
    const refused = await visitor.call('PUT', path, { address, key: newPassword() });
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain('SECRETS_KEY');
  } finally {
    await withoutKey.app.close();
  }
});

async function models() {
  return z.array(modelSchema).parse((await admin.call('GET', '/api/model-entries')).body);
}
const sync = () => admin.call('POST', '/api/model-entries/sync', {});

test('sync matches families, applies reported prices, retires missing names and preserves the dated list on failure', async () => {
  await admin.call('PUT', '/api/proxy-link', { address, key });
  const familyPath = '/api/capability-entries/model_family/qwen/versions';
  const [family] = z
    .array(z.object({ entry: z.record(z.string(), z.json()) }))
    .parse((await admin.call('GET', familyPath)).body);
  expect(
    (
      await admin.call('POST', familyPath, {
        baseNumber: 1,
        reason: 'Exercise retirement of a test alias',
        entry: { ...family?.entry, retired: [{ match: 'retired-demo', date: '2026-07-24' }] },
      })
    ).status,
  ).toBe(201);
  catalogue.models.push({
    model_name: 'retired-demo',
    litellm_params: { model: 'retired-demo' },
    model_info: {},
  });
  expect((await sync()).status).toBe(201);
  const list = await models();
  expect(list.find((m) => m.name === 'mistral-large-4')).toMatchObject({
    state: 'discovered',
    match: 'matched',
    family: 'mistral',
    currentVersion: {
      content: {
        contextWindow: 1048576,
        maxOutputTokens: 262144,
        inputPricePerMillion: 2,
        outputPricePerMillion: 6,
        priceDate: anyText,
      },
    },
    lastSyncedAt: anyText,
  });
  expect(list.find((m) => m.name === 'retired-demo')).toMatchObject({
    state: 'retired',
    match: 'retired',
  });
  const project = '/api/projects/' + (await sampleProject(admin)) + '/';
  const house = modelConfigVersionSchema
    .array()
    .parse((await admin.call('GET', project + 'model-configs')).body)
    .find((config) => config.model === 'gpt-6-luna');
  if (!house) throw new Error('Missing saved model config');
  const position = catalogue.models.findIndex((m) => m.model_name === 'gpt-6-luna');
  expect(position).toBeGreaterThanOrEqual(0);
  const removed = catalogue.models.splice(position, 1);
  try {
    expect((await sync()).status).toBe(201);
    const draft = await admin.call('POST', project + 'drafts', {
      kind: 'model_config',
      fromVersionId: house.versionId,
    });
    const warning: unknown = expect.stringMatching(/gpt-6-luna is retired.*approved model/i);
    expect(draft).toMatchObject({
      status: 201,
      body: {
        modelEntryId: house.modelEntryId,
        content: { modelEntryVersionId: house.modelEntryVersionId },
        warnings: [warning],
      },
    });
    const { id } = z.object({ id: z.guid() }).parse(draft.body);
    const url = project + 'drafts/' + id;
    expect((await admin.call('GET', url + '/review')).body).toMatchObject({ warnings: [warning] });
    expect(
      await admin.call('POST', url + '/save', {
        reason: 'Keep the same model',
        seenVersionId: house.versionId,
      }),
    ).toMatchObject({
      status: 400,
      body: { message: 'Choose a version of an approved model entry.' },
    });
    expect((await admin.call('GET', url)).body).toEqual(draft.body);
  } finally {
    catalogue.models.splice(position, 0, ...removed);
    await sync();
  }
  const unknown = list.find((m) => m.name === 'acme-large-2');
  expect(unknown).toMatchObject({ state: 'discovered', family: null, match: 'needs_registration' });
  const index = catalogue.models.findIndex((m) => m.model_name === 'acme-large-2');
  const gone = catalogue.models.splice(index, 1);
  await sync();
  expect((await models()).find((m) => m.id === unknown?.id)?.state).toBe('retired');
  catalogue.models.push(...gone);
  await sync();
  const restored = await models();
  expect(restored.find((m) => m.id === unknown?.id)?.state).toBe('discovered');
  await admin.call('PUT', '/api/proxy-link', { address: 'http://127.0.0.1:1', key: newPassword() });
  expect((await sync()).status).toBe(502);
  expect(await models()).toEqual(restored);
  await admin.call('PUT', '/api/proxy-link', { address, key });
});

test('a provider prefix alone does not change the model version, dated prices or warning', async () => {
  await admin.call('PUT', '/api/proxy-link', { address, key });
  const item = catalogue.models.find((m) => m.model_name === 'mistral-large-4');
  if (!item) throw new Error('Missing proxy model');
  const read = async () => {
    expect((await sync()).status).toBe(201);
    return (await models()).find((m) => m.name === item.model_name);
  };
  const before = await read();
  expect(before).toMatchObject({
    warning: null,
    currentVersion: {
      content: {
        realModel: 'mistral/mistral-large-4',
        inputPricePerMillion: 2,
        outputPricePerMillion: 6,
        priceDate: anyText,
      },
    },
  });
  const qualified = item.litellm_params.model;
  try {
    item.litellm_params.model = 'mistral-large-4';
    expect(await read()).toMatchObject({ warning: null, currentVersion: before?.currentVersion });
  } finally {
    item.litellm_params.model = qualified;
  }
  expect(await read()).toMatchObject({ warning: null, currentVersion: before?.currentVersion });
});

test('registration uses the proxy template, requires approval for every assignment, and flags a changed real model', async () => {
  await admin.call('PUT', '/api/proxy-link', { address, key });
  await sync();
  const model = (await models()).find((m) => m.name === 'acme-large-2');
  if (!model) throw new Error('Missing model');
  const path = '/api/model-entries/' + model.id;
  const assign = (job: string) =>
    admin.call('PUT', '/api/model-assignments/' + job, {
      modelEntryId: model.id,
      reason: 'Try ' + job,
    });
  const template = await admin.call('GET', path + '/template');
  expect(template.body).toMatchObject({
    contextWindow: 8192,
    realModel: 'acme-large-2',
    capabilities: {
      settings: {
        context_window: { max: 8192 },
        tool_calls: { support: 'yes' },
        temperature: { support: 'unknown' },
      },
    },
  });
  const version = await admin.call('POST', path + '/versions', {
    content: template.body,
    baseVersionId: model.currentVersion.id,
    reason: 'Use reported limits',
  });
  expect(version.status).toBe(201);
  for (const job of ['judge', 'ai_reviewer', 'default_model'])
    expect((await assign(job)).status).toBe(400);
  const approve = () => admin.call('POST', path + '/approve', {});
  expect((await approve()).status).toBe(201);
  for (const job of ['judge', 'ai_reviewer', 'default_model'])
    expect((await assign(job)).status).toBe(200);
  expect((await admin.call('GET', '/api/model-assignments')).body).toMatchObject({
    judge: { modelEntryId: model.id },
    ai_reviewer: { modelEntryId: model.id },
    default_model: { modelEntryId: model.id },
  });
  const item = catalogue.models.find((m) => m.model_name === model.name);
  if (!item) throw new Error('Missing proxy model');
  const changeWarning: unknown = expect.stringContaining('acme-large-3');
  item.litellm_params.model = 'acme-large-3';
  await sync();
  expect((await admin.call('GET', path)).body).toMatchObject({
    warning: changeWarning,
    currentVersion: { savedById: null, number: 3, content: { realModel: 'acme-large-3' } },
  });
  expect((await admin.call('GET', '/api/emails')).body).toContainEqual(
    expect.objectContaining({ kind: 'model_change' }),
  );
  const trail = await admin.call(
    'GET',
    '/api/projects/' + (await sampleProject(admin)) + '/trail?kind=model_entry&itemId=' + model.id,
  );
  const entries = z.object({ entries: z.array(z.unknown()) }).parse(trail.body).entries;
  expect(entries[0]).toMatchObject({ by: null, number: 3, reason: changeWarning });
  await approve();
  expect((await admin.call('GET', path)).body).toMatchObject({ warning: null });
});

test('the assigned default drafts from public pages only, keeps verified sources and awaits approval', async () => {
  await admin.call('PUT', '/api/proxy-link', { address, key });
  catalogue.models.push({
    model_name: 'new-model',
    litellm_params: { model: 'new-model' },
    model_info: {
      max_input_tokens: 8192,
      max_output_tokens: 1024,
      input_cost_per_token: 0.000002,
      output_cost_per_token: 0.000006,
    },
  });
  await sync();
  const list = await models();
  const model = list.find((m) => m.name === 'new-model');
  const writer = list.find((m) => m.name === 'gpt-6-luna');
  if (!model || !writer) throw new Error('Missing model');
  const assign = (id: string) =>
    admin.call('PUT', '/api/model-assignments/default_model', { modelEntryId: id });
  expect(
    (await admin.call('POST', '/api/model-entries/' + writer.id + '/approve', {})).status,
  ).toBe(201);
  expect((await assign(writer.id)).status).toBe(200);
  const { projects } = z
    .object({ projects: z.array(z.object({ id: z.string() })) })
    .parse((await admin.call('GET', '/api/session')).body);
  const path = '/api/model-entries/' + model.id;
  const draft = (page: string) =>
    admin.call('POST', path + '/web-drafts', { projectId: projects[0]?.id, pages: [page] });
  const site = 'https://93.184.216.34';
  nock.disableNetConnect();
  nock.enableNetConnect(/^127\.0\.0\.1/);
  try {
    for (const forbidden of [
      'http://93.184.216.34/model',
      'https://127.0.0.1',
      'https://[::1]/',
      'https://169.254.169.254/',
      'https://10.2.0.1/',
    ]) {
      expect((await draft(forbidden)).status).toBe(400);
    }
    nock(site).get('/empty').reply(200, 'No figures');
    expect((await draft(site + '/empty')).body).toMatchObject({
      template: { capabilities: { settings: { temperature: { support: 'unknown' } } } },
    });
    const docs = nock(site)
      .get('/model')
      .reply(200, '[canned-model: draft] Temperature ranges from 0 to 1.');
    const result = await draft(site + '/model');
    expect(docs.isDone()).toBe(true);
    expect(result.body).toMatchObject({
      content: {
        origin: 'web_lookup',
        contextWindow: 8192,
        inputPricePerMillion: 2,
        outputPricePerMillion: 6,
        priceDate: anyText,
        maxOutputTokens: 1024,
        capabilities: {
          settings: {
            temperature: { support: 'yes', min: 0, max: 1, source: site + '/model' },
            max_output_tokens: { support: 'yes', max: 1024 },
            thinking_effort: { support: 'unknown' },
          },
        },
      },
    });
    expect((await admin.call('GET', path)).body).toMatchObject({ state: 'draft' });
    expect((await assign(model.id)).status).toBe(400);
    expect((await admin.call('POST', path + '/approve', {})).status).toBe(201);
    expect((await assign(model.id)).status).toBe(200);
    const build = z
      .array(z.object({ id: z.string() }))
      .parse((await admin.call('GET', '/api/harness-builds')).body)[0];
    if (!build) throw new Error('No installed build');
    const options = await admin.call(
      'GET',
      '/api/config-options?harnessBuildId=' + build.id + '&modelEntryId=' + model.id,
    );
    expect(options.body).toMatchObject({
      thinkingEffort: {
        allowed: false,
        reason: 'Support is unknown. Ask an admin to complete the model entry.',
      },
    });
    const budget = projectBudgetSchema.parse(
      (await admin.call('GET', '/api/projects/' + String(projects[0]?.id) + '/budget')).body,
    );
    expect(
      budget.byPurpose.find((p) => p.purpose === 'web_draft')?.unknownPriceCalls,
    ).toBeGreaterThan(0);
  } finally {
    nock.cleanAll();
    nock.enableNetConnect();
  }
});

import { capabilityTestSchema } from '../src/models/models.schema.js';
import { projectBudgetSchema } from '../src/experiments/options.schema.js';

test('capability probes charge the selected project and change only the settings approved by a person', async () => {
  await admin.call('PUT', '/api/proxy-link', { address, key });
  await sync();
  const projectId = await sampleProject(admin);
  const entry = (await models()).find((m) => m.name === 'gpt-6-luna');
  if (!entry) throw new Error('No sample model');
  expect((await admin.call('POST', '/api/model-entries/' + entry.id + '/approve', {})).status).toBe(
    201,
  );
  const url = '/api/model-entries/' + entry.id + '/capability-tests';
  const current = async () => (await models()).find((m) => m.id === entry.id)?.currentVersion;
  expect((await admin.call('GET', url + '/estimate')).body).toEqual({ calls: 7, costUsd: null });
  expect((await admin.call('GET', url)).body).toEqual([]);
  const run = async () =>
    capabilityTestSchema.parse((await admin.call('POST', url, { projectId })).body);
  const result = await run();
  expect(result.results.find((r) => r.setting === 'tool_calls')).toMatchObject({
    outcome: 'differs',
    correction: { support: 'no' },
  });
  expect(result.results.filter((r) => r.setting === 'thinking_effort').map((r) => r.value)).toEqual(
    ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
  );
  expect((await admin.call('GET', url)).body).toEqual([result]);
  expect(await current()).toEqual(entry.currentVersion);
  const budget = projectBudgetSchema.parse(
    (await admin.call('GET', '/api/projects/' + projectId + '/budget')).body,
  );
  expect(budget.byPurpose.find((p) => p.purpose === 'model_test')).toMatchObject({
    unknownPriceCalls: 7,
  });
  const approve = () =>
    admin.call('POST', '/api/capability-tests/' + result.id + '/approve', {
      settings: ['tool_calls'],
    });
  expect((await approve()).status).toBe(201);
  expect(await current()).toMatchObject({
    number: entry.currentVersion.number + 1,
    startedFromId: entry.currentVersion.id,
    content: { capabilities: { settings: { tool_calls: { support: 'no' } } } },
  });
  expect((await approve()).status).toBe(409);
  await admin.call('PUT', '/api/proxy-link', { address: 'http://127.0.0.1:1', key: newPassword() });
  try {
    const failed = await run();
    expect(
      failed.results
        .filter((r) => r.setting === 'tool_calls' || r.setting === 'thinking_effort')
        .every((r) => r.outcome === 'untested' && r.correction === null),
    ).toBe(true);
  } finally {
    await admin.call('PUT', '/api/proxy-link', { address, key });
  }
});
