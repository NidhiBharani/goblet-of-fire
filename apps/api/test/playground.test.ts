import { expect, test } from 'vitest';
import { z } from 'zod';
import { configVersionListSchema } from '../src/configs/config.schema.js';
import { admin, engineer, make, read, sample } from './project-fixture.js';

test('Playground pins a private saved version and replays messages under unsaved settings', async () => {
  const path = sample + '/chats';
  const versions = configVersionListSchema.parse(await read(sample + '/config-versions'));
  const saved = versions.find((v) => v.name === 'House config');
  if (!saved) throw new Error('Missing House config');
  const deployments = await read(sample + '/deployments');
  const experiments = await read(sample + '/experiments');
  const original = await make(path, { configVersionId: saved.versionId });
  expect(original).toMatchObject({ deploymentId: null, configVersionId: saved.versionId });
  const { id } = z.object({ id: z.guid() }).parse(original);
  expect(
    (await admin.call('POST', path + '/' + id + '/messages', { text: 'Refund limit?' })).status,
  ).toBe(202);
  const before = await read(path + '/' + id);
  const setup = {
    harnessBuildId: saved.harnessBuildId,
    modelEntryId: saved.modelEntryId,
    settings: { ...saved.settings, profiles: { mode: 'none' }, stepBudget: 19 },
  };
  expect((await engineer.call('POST', path, { setup, replayOf: id })).status).toBe(404);
  const replay = await make(path, { setup, replayOf: id });
  expect(replay).toMatchObject({
    deploymentId: null,
    configVersionId: null,
    config: setup,
    sessions: [{ replies: [{ text: 'Refund limit?', reply: null, files: [] }] }],
  });
  expect(await read(path + '/' + id)).toEqual(before);
  expect(await read(sample + '/deployments')).toEqual(deployments);
  expect(await read(sample + '/experiments')).toEqual(experiments);
  expect((await engineer.call('GET', path)).body).toEqual([]);
  expect((await engineer.call('GET', path + '/' + id)).status).toBe(404);
  expect(await read(sample + '/config-versions')).toEqual(versions);
  const budget = sample + '/budget';
  try {
    expect((await admin.call('PUT', budget, { amountUsd: 0 })).status).toBe(200);
    expect(await admin.call('POST', path, { setup, replayOf: id })).toMatchObject({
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

test('Playground explains an incompatible profile before starting, without exposing its contents', async () => {
  const [saved] = configVersionListSchema.parse(await read(sample + '/config-versions'));
  if (!saved) throw new Error('Missing config');
  const { versionId } = z.object({ versionId: z.guid() }).parse(
    await make(sample + '/profiles', {
      name: 'Other harness',
      harnessName: 'opencode',
      instructions: 'Private refund instructions',
      reason: 'Test the other harness',
    }),
  );
  const options = await read(sample + '/chat-options');
  expect(JSON.stringify(options)).not.toContain('Private refund instructions');
  const profiles = z
    .object({
      profiles: z.array(
        z.object({
          versions: z.array(z.object({ id: z.guid(), refusals: z.record(z.string(), z.string()) })),
        }),
      ),
    })
    .parse(options).profiles;
  const reason = profiles.flatMap((p) => p.versions).find((v) => v.id === versionId)?.refusals[
    saved.harnessBuildId
  ];
  expect(reason).toMatch(/belongs to opencode.*No profile/);
  const setup = {
    harnessBuildId: saved.harnessBuildId,
    modelEntryId: saved.modelEntryId,
    settings: { ...saved.settings, profiles: { mode: 'named', profileVersionId: versionId } },
  };
  expect(await admin.call('POST', sample + '/chats', { setup })).toMatchObject({
    status: 400,
    body: { message: reason },
  });
  for (const input of [
    { setup, configVersionId: saved.versionId },
    { agentId: versionId, configVersionId: saved.versionId },
    { deploymentId: versionId, setup },
  ])
    expect((await admin.call('POST', sample + '/chats', input)).status).toBe(400);
});
