import { expect, test } from 'vitest';
import { z } from 'zod';
import { channelPair } from './channel-pair.js';
import { admin, engineer, make, read, sample } from './project-fixture.js';

test('Playground pins a private saved version and replays messages under unsaved settings', async () => {
  const path = sample + '/chats';
  const { pair, model, harness } = await channelPair(admin, sample, 'Playground');
  const models = await read(sample + '/model-config-versions');
  const harnesses = await read(sample + '/harness-config-versions');
  const deployments = await read(sample + '/deployments');
  const experiments = await read(sample + '/experiments');
  const original = await make(path, pair);
  expect(original).toMatchObject({
    deploymentId: null,
    configVersionId: null,
    config: {
      ...pair,
      modelEntryVersionId: model.modelEntryVersionId,
      harnessBuildId: harness.harnessBuildId,
      harnessSettings: { instructions: '', stepBudget: 30 },
    },
  });
  const { id } = z.object({ id: z.guid() }).parse(original);
  await admin.ok(202, 'POST', path + '/' + id + '/messages', { text: 'Refund limit?' });
  const before = await read(path + '/' + id);
  const overrides = {
    maxOutputTokens: 512,
    stepBudget: 19,
    instructions: 'Always ask for a receipt.',
  };
  await engineer.ok(404, 'POST', path, { ...pair, overrides, replayOf: id });
  const replay = await make(path, { ...pair, overrides, replayOf: id });
  expect(replay).toMatchObject({
    deploymentId: null,
    configVersionId: null,
    config: {
      ...pair,
      settings: { maxOutputTokens: 512 },
      harnessSettings: { stepBudget: 19, instructions: overrides.instructions },
    },
    sessions: [{ replies: [{ text: 'Refund limit?', reply: null, files: [] }] }],
  });
  expect(await read(path + '/' + id)).toEqual(before);
  expect(await read(sample + '/deployments')).toEqual(deployments);
  expect(await read(sample + '/experiments')).toEqual(experiments);
  expect((await engineer.call('GET', path)).body).toEqual([]);
  await engineer.ok(404, 'GET', path + '/' + id);
  expect(await read(sample + '/model-config-versions')).toEqual(models);
  expect(await read(sample + '/harness-config-versions')).toEqual(harnesses);
  const budget = sample + '/budget';
  try {
    await admin.ok(200, 'PUT', budget, { amountUsd: 0 });
    expect(await admin.call('POST', path, { ...pair, overrides, replayOf: id })).toMatchObject({
      status: 409,
      body: { code: 'project_budget' },
    });
    expect(
      await admin.call('POST', path + '/' + id + '/messages', { text: 'Continue' }),
    ).toMatchObject({
      status: 409,
      body: { code: 'project_budget' },
    });
  } finally {
    await admin.call('PUT', budget, { amountUsd: null });
  }
});

test('Playground offers saved components and explains incompatible private overrides before starting', async () => {
  const { pair, model, harness } = await channelPair(admin, sample, 'Help');
  const options = await read(sample + '/chat-options');
  const versions = z.array(z.object({ name: z.string(), versionId: z.guid() }));
  const choices = z.object({ modelConfigs: versions, harnessConfigs: versions }).parse(options);
  expect(choices.modelConfigs).toContainEqual({ versionId: model.versionId, name: 'Help' });
  expect(choices.harnessConfigs).toContainEqual({ versionId: harness.versionId, name: 'Help' });
  expect(options).not.toHaveProperty('configs');
  const input = { ...pair, overrides: { memoryMode: 'on_from_seed' } };
  for (const suffix of ['/chat-options', '/chats']) {
    expect(await admin.call('POST', sample + suffix, input)).toMatchObject({
      status: 422,
      body: {
        code: 'config_cannot_run',
        message: 'Choose a seed memory version for this memory mode.',
      },
    });
  }
  for (const body of [
    { configVersionId: model.versionId },
    { ...pair, setup: {} },
    { ...pair, deploymentId: model.versionId },
    { ...pair, overrides: { profiles: { mode: 'none' } } },
  ])
    await admin.ok(400, 'POST', sample + '/chats', body);
  const ok = await make(sample + '/chat-options', { ...pair, overrides: { stepBudget: 9 } });
  expect(ok).toMatchObject({ name: 'Help v1 / Help v1', settings: { stepBudget: 9 } });
});
test('Playground keeps private changes visible in history when the saved versions stay the same', async () => {
  const { pair, model } = await channelPair(admin, sample, 'Short reply');
  const path = sample + '/chats';
  const overrides = { stepBudget: 13, maxOutputTokens: 120 };
  const changed = await make(path, { ...pair, overrides });
  expect(changed).toMatchObject({ config: { ...pair, overrides } });
  const chat = path + '/' + z.object({ id: z.guid() }).parse(changed).id;
  expect(await read(chat)).toMatchObject({ config: { ...pair, overrides } });
  await admin.ok(201, 'POST', '/api/model-entries/' + model.modelEntryId + '/disable', {});
  const refused = await admin.call('POST', chat + '/messages', {
    text: 'Do not substitute a different version.',
  });
  expect(refused).toMatchObject({ status: 409, body: { code: 'config_cannot_run' } });
  expect(JSON.stringify(refused.body)).toContain('Choose an approved model.');
});
