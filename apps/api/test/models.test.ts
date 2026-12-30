import { containsRow } from './contains-row.js';
import {
  harnessBuildListSchema,
  harnessConfigVersionSchema,
  modelConfigVersionSchema,
} from '../src/configs/config.schema.js';
import { modelSchema } from '../src/models/models.schema.js';
import { versionsToRun, scriptHarness } from './platform.js';
import { capabilityVersionSchema } from '../src/capabilities/capabilities.schema.js';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { newPassword, Platform, usePasswordLink, Visitor } from './platform.js';

const anyText: unknown = expect.any(String);
let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;

beforeAll(async () => {
  platform = await Platform.start();
  const started = await platform.startApi();
  app = started.app;
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

async function read(path: string) {
  const answer = await admin.call('GET', '/api/' + path);
  expect(answer.status).toBe(200);
  return answer.body;
}

test('setup imports five sourced model families and the installed adapter once', async () => {
  await platform.setUp();
  const settings = z.record(z.string(), z.object({ source: z.url() }));
  const rows = z
    .array(
      z.object({
        kind: z.string(),
        name: z.string(),
        number: z.literal(1),
        entry: z.object({ settings, models: z.array(z.object({ settings })).optional() }),
      }),
    )
    .parse(await read('capability-entries'));
  expect(
    rows
      .filter((row) => row.kind === 'model_family')
      .map((row) => row.name)
      .sort(),
  ).toEqual(['claude', 'gemini', 'gpt-6', 'mistral', 'qwen']);
  const builds = z.array(z.object({ name: z.string() })).parse(await read('harness-builds'));
  expect(rows.find((row) => row.kind === 'adapter' && row.name === builds[0]?.name)).toBeDefined();
});

test('capability edits keep the author, time and reason, reject invalid JSON and survive setup', async () => {
  const path = 'capability-entries/model_family/qwen/versions';
  const first = z
    .array(z.object({ id: z.string(), entry: z.record(z.string(), z.json()) }))
    .parse(await read(path))[0];
  const edit = (entry: unknown) =>
    admin.call('POST', '/api/' + path, { entry, baseNumber: 1, reason: 'Correct the label' });
  const broken = await edit('{"kind":,}');
  expect(broken.status).toBe(400);
  expect(JSON.stringify(broken.body)).toMatch(/position|column/i);
  const invalid = await edit({ ...first?.entry, label: 0 });
  expect(invalid.status).toBe(400);
  expect(JSON.stringify(invalid.body)).toContain('label');
  const entry = { ...first?.entry, label: 'Qwen family' };
  expect((await edit(entry)).status).toBe(201);
  expect((await edit(entry)).status).toBe(409);
  await platform.setUp();
  expect(await read(path)).toMatchObject([
    {
      number: 2,
      entry,
      note: 'Correct the label',
      savedById: anyText,
      createdAt: anyText,
      startedFromId: first?.id,
    },
    { number: 1, savedById: null },
  ]);
});

test('the existing model is approved with its limits and unknown prices, and edits and restores make versions', async () => {
  const first = z
    .array(
      z.object({
        id: z.string(),
        currentVersion: z.object({ id: z.string(), content: z.record(z.string(), z.json()) }),
      }),
    )
    .parse(await read('model-entries'))[0];
  const path = 'model-entries/' + (first?.id ?? '');
  expect(await read(path)).toMatchObject({
    state: 'approved',
    family: 'gpt-6',
    match: 'matched',
    currentVersion: {
      number: 1,
      content: {
        contextWindow: 922000,
        maxOutputTokens: 128000,
        inputPricePerMillion: null,
        outputPricePerMillion: null,
        priceDate: null,
      },
    },
  });
  const content = {
    ...first?.currentVersion.content,
    inputPricePerMillion: 2.5,
    outputPricePerMillion: 7,
    priceDate: '2026-12-21',
  };
  const save = (changes: object) =>
    admin.call('POST', '/api/' + path + '/versions', {
      baseVersionId: first?.currentVersion.id,
      reason: 'New prices',
      content: { ...content, ...changes },
    });
  const bad = await save({ contextWindow: -5 });
  expect(bad.status).toBe(400);
  expect(JSON.stringify(bad.body)).toContain('contextWindow');
  const saved = await save({});
  expect(saved.status).toBe(201);
  expect((await save({})).status).toBe(409);
  const previous = z.object({ id: z.string() }).parse(saved.body);
  expect(
    (
      await admin.call('POST', '/api/' + path + '/restore', {
        versionId: first?.currentVersion.id,
        baseVersionId: previous.id,
        reason: 'Correct price date',
      })
    ).status,
  ).toBe(201);
  expect(await read(path + '/versions')).toMatchObject([
    { number: 3, startedFromId: first?.currentVersion.id, content: { inputPricePerMillion: null } },
    { number: 2, content: { inputPricePerMillion: 2.5, priceDate: '2026-12-21' } },
    { number: 1 },
  ]);
});

async function parts() {
  const { projects } = z
    .object({ projects: z.array(z.object({ id: z.string() })) })
    .parse(await read('session'));
  const root = 'projects/' + (projects[0]?.id ?? '');
  const [house] = modelConfigVersionSchema.array().parse(await read(root + '/model-configs'));
  const harness = harnessConfigVersionSchema
    .array()
    .parse(await read(root + '/harness-configs'))
    .find((v) => v.name === 'House harness');
  if (!house || !harness) throw new Error('Setup did not prepare a config.');
  const build = { id: harness.harnessBuildId, name: harness.harness.name };
  const model = { id: house.modelEntryId, name: house.model };
  return {
    build,
    model,
    path: 'config-options?harnessBuildId=' + build.id + '&modelEntryId=' + model.id,
  };
}

test('config options intersect limits, explain conditional and unavailable settings and honor a pair override', async () => {
  const { build, model, path } = await parts();
  expect(await read(path)).toMatchObject({
    temperature: {
      allowed: true,
      onlyWhen: { thinkingEffort: ['none'] },
      reason: anyText,
    },
    thinkingEffort: {
      values: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      appliedBy: 'gateway',
    },
    maxOutputTokens: { min: 1, max: 128000 },
    memoryMode: { allowed: true, values: ['on', 'on_from_seed', 'shared', 'off'] },
  });
  const url = '/api/capability-entries/adapter/' + build.name + '/versions';
  const adapter = z.array(capabilityVersionSchema).parse(await read(url.slice(5)))[0]?.entry;
  if (adapter?.kind !== 'adapter') throw new Error('No adapter');
  const max = adapter.settings.max_output_tokens;
  const edit = await admin.call('POST', url, {
    baseNumber: 1,
    reason: 'Smaller output',
    entry: {
      ...adapter,
      settings: { ...adapter.settings, max_output_tokens: { ...max, max: 2048 } },
    },
  });
  expect(edit.status).toBe(201);
  const projectId = z
    .object({ projects: z.array(z.object({ id: z.string() })) })
    .parse(await read('session')).projects[0]?.id;
  if (!projectId) throw new Error('Missing project');
  const trail = await read('projects/' + projectId + '/trail?kind=adapter_map');
  const authorName: unknown = expect.objectContaining({ name: 'Mara' });
  const changeEffect: unknown = expect.objectContaining({ kind: 'new_runs' });
  expect(z.object({ entries: z.array(z.unknown()) }).parse(trail).entries).toContainEqual(
    expect.objectContaining({
      itemName: adapter.label,
      reason: 'Smaller output',
      number: 2,
      by: authorName,
      effect: changeEffect,
    }),
  );
  expect(await read(path)).toMatchObject({ maxOutputTokens: { max: 2048 } });
  const entry = {
    kind: 'pair',
    adapter: build.name,
    model: model.name,
    settings: {
      max_output_tokens: {
        type: 'integer',
        support: 'yes',
        max: 4096,
        source: 'https://docs.example/model',
      },
    },
  };
  expect(
    (
      await admin.call('POST', '/api/capability-entries/pair/example/versions', {
        baseNumber: 0,
        reason: 'This pair accepts more',
        entry,
      })
    ).status,
  ).toBe(201);
  expect(await read(path)).toMatchObject({ maxOutputTokens: { max: 4096 } });
});

async function startTrial() {
  const { projects } = z
    .object({ projects: z.array(z.object({ id: z.string() })) })
    .parse(await read('session'));
  const project = projects[0]?.id ?? '';
  const path = 'projects/' + project + '/trials';
  const started = await admin.call('POST', '/api/' + path, await versionsToRun(admin, project));
  return { started, path };
}

test('trials keep their prices and map versions, and disabling the model names and stops its configs', async () => {
  const { model } = await parts();
  const path = 'model-entries/' + model.id;
  const first = modelSchema.parse(await read(path)).currentVersion;
  expect(await read(path + '/estimate?inputTokens=1000&outputTokens=25')).toMatchObject({
    estimate: 'unknown',
  });
  const before = await startTrial();
  const id = z.object({ id: z.string() }).parse(before.started.body).id;
  const getTrial = () => read(before.path + '/' + id);
  expect(await getTrial()).toMatchObject({
    modelEntryVersionId: first.id,
    adapterEntryId: anyText,
    modelEntryVersion: { inputPricePerMillion: null },
  });
  const save = await admin.call('POST', '/api/' + path + '/versions', {
    baseVersionId: first.id,
    content: {
      ...first.content,
      priceDate: '2026-12-21',
      inputPricePerMillion: 1,
      outputPricePerMillion: 4,
    },
    reason: 'New rates',
  });
  expect(save.status).toBe(201);
  const next = await startTrial();
  expect(
    await read(next.path + '/' + z.object({ id: z.string() }).parse(next.started.body).id),
  ).toMatchObject({ modelEntryVersion: { inputPricePerMillion: 1 } });
  expect(await getTrial()).toMatchObject({
    modelEntryVersionId: first.id,
    modelEntryVersion: { inputPricePerMillion: null },
  });
  const disabledReason: unknown = expect.stringContaining('disabled');
  const disabled = await admin.call('POST', '/api/' + path + '/disable', {});
  expect(disabled.body).toMatchObject({
    configs: [{ name: 'House model' }],
  });
  expect((await startTrial()).started).toMatchObject({
    status: 400,
    body: {
      refusals: [
        {
          setting: 'modelEntryId',
          reason: disabledReason,
          instead: anyText,
        },
      ],
    },
  });
  await admin.call('POST', '/api/' + path + '/approve', {});
  expect((await admin.call('GET', '/api/activity?action=model_approved')).body).toMatchObject({
    entries: containsRow({ action: 'model_approved' }),
  });
});

test('an admin adds a named model as a draft and can see which configs and runs a change affects', async () => {
  const name = 'mistral-small-2603';
  const add = () =>
    admin.call('POST', '/api/model-entries', { name, reason: 'Register the proxy name' });
  expect(await add()).toMatchObject({
    status: 201,
    body: {
      state: 'draft',
      family: 'mistral',
      currentVersion: { number: 1, content: { contextWindow: 262144 } },
    },
  });
  expect((await add()).status).toBe(409);
  const { model } = await parts();
  expect(await read('model-entries/' + model.id)).toMatchObject({
    configs: [{ name: 'House model' }],
    runs: [],
  });
});

test('unknown tool support names the missing model information when saving a config', async () => {
  const { build } = await parts();
  const added = await admin.call('POST', '/api/model-entries', {
    name: 'unclassified',
    reason: 'Check registration',
  });
  const { id } = modelSchema.parse(added.body);
  expect((await admin.call('POST', '/api/model-entries/' + id + '/approve', {})).status).toBe(201);
  const project = z
    .object({ projects: z.array(z.object({ id: z.string() })) })
    .parse(await read('session')).projects[0];
  if (!project) throw new Error('Missing project');
  const refusal = await admin.call('POST', '/api/projects/' + project.id + '/configs', {
    name: 'Missing tool information',
    reason: 'Check tool support',
    harnessBuildId: build.id,
    modelEntryId: id,
    settings: {
      temperature: null,
      thinkingEffort: null,
      maxOutputTokens: null,
      stepBudget: 10,
      tokenBudget: 1000,
    },
  });
  const unknown: unknown = expect.stringContaining(
    'Support is unknown. Ask an admin to complete the model entry.',
  );
  expect(refusal).toMatchObject({
    status: 400,
    body: { refusals: [{ setting: 'toolCalls', reason: unknown }] },
  });
});

test('the config form explains locked tools even on an older capability map', async () => {
  const { model } = await parts();
  const { manifest, capabilities } = scriptHarness();
  const build = harnessBuildListSchema
    .parse(await read('harness-builds'))
    .find((b) => b.name === manifest.name);
  if (!build) throw new Error('Missing build');
  const tools = capabilities.settings.tools;
  const change = await admin.call(
    'POST',
    '/api/capability-entries/adapter/' + manifest.name + '/versions',
    {
      baseNumber: 1,
      reason: 'Reproduce the older map',
      entry: {
        ...capabilities,
        settings: { ...capabilities.settings, tools: { ...tools, reason: 'CLI tool allowlist' } },
      },
    },
  );
  expect(change.status).toBe(201);
  const options = await read(
    'config-options?harnessBuildId=' + build.id + '&modelEntryId=' + model.id,
  );
  const explanation: unknown = expect.stringMatching(/files.*terminal/i);
  expect(options).toMatchObject({ tools: { reason: explanation } });
});
