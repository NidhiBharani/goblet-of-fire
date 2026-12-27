import { z } from 'zod';
import { modelSchema } from '../src/models/models.schema.js';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createApp } from '../../canned-model/src/app.js';
import { sampleCatalogue } from '../../canned-model/src/models.controller.js';
import { startGateway, type Gateway } from '../../gateway/src/gateway.js';
import { readSettingsOrExit } from '../../gateway/src/settings.js';
import { newPassword, Platform, usePasswordLink, Visitor } from './platform.js';

let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;
let gateway: Gateway;
let canned: NestExpressApplication;
let address: string;
const key = newPassword();
const catalogue = { ...sampleCatalogue(), key };
const gatewaySettings = readSettingsOrExit({ CONTROL_HOST: '127.0.0.1' });
const secretsKey = newPassword();
beforeAll(async () => {
  canned = await createApp([resolve(import.meta.dirname, '../../canned-model/scripts')], catalogue);
  await canned.listen(0, '127.0.0.1');
  address = (await canned.getUrl()) + '/v1';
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
  expect((await admin.call('GET', path)).body).toEqual({
    address: 'http://127.0.0.1:1/v1',
    source: 'env',
    savedAt: null,
    keySet: true,
  });
  const probe = async (body: object) => (await admin.call('POST', path + '/test', body)).body;
  expect(await probe({})).toMatchObject({ result: 'wrong_address' });
  expect(await probe({ address, key: newPassword() })).toMatchObject({ result: 'key_refused' });
  const models = catalogue.models.splice(0);
  expect(await probe({ address, key })).toMatchObject({ result: 'no_models', modelCount: 0 });
  catalogue.models.push(...models);
  const saved = await admin.call('PUT', path, { address, key });
  expect(saved.body).toEqual({
    address,
    source: 'saved',
    savedAt: expect.any(String),
    keySet: true,
  });
  const control = gateway.controlPort;
  await gateway.close();
  gateway = await startGateway(gatewaySettings, { chat: 0, control });
  expect((await admin.call('GET', path)).body).toEqual(saved.body);
  expect(await probe({})).toMatchObject({ result: 'ok', modelCount: 4 });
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
  catalogue.models.push({
    model_name: 'deepseek-chat',
    litellm_params: { model: 'deepseek-chat' },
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
        priceDate: expect.any(String),
      },
    },
    lastSyncedAt: expect.any(String),
  });
  expect(list.find((m) => m.name === 'deepseek-chat')).toMatchObject({
    state: 'retired',
    match: 'retired',
  });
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
