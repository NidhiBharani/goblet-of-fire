import { expect, test } from 'vitest';
import {
  harnessConfigVersionSchema,
  modelConfigVersionSchema,
} from '../src/configs/config.schema.js';
import { seedMemorySchema, skillSchema } from '../src/profiles/profile.schema.js';
import { channelPair } from './channel-pair.js';
import { admin, call, engineer, make, named, projects, read, sample } from './project-fixture.js';

const reason = 'Compare refund rules';
const files = (text: string) => [
  { path: 'SKILL.md', content: '---\nname: returns\ndescription: Refunds\n---\n' + text },
  { path: 'rules.txt', content: 'Retain the receipt.' },
];

async function withResources() {
  const { model, harness } = await channelPair(admin, sample, 'Returns');
  const skill = skillSchema.parse(
    await call(
      'POST',
      sample + '/skills',
      {
        reason,
        files: files('Allow thirty days.'),
      },
      engineer,
    ),
  );
  const seed = seedMemorySchema.parse(
    await call(
      'POST',
      sample + '/seed-memories',
      {
        reason,
        name: 'Receipts',
        text: 'Order 791',
      },
      engineer,
    ),
  );
  const configured = harnessConfigVersionSchema.parse(
    await call(
      'POST',
      sample + '/harness-configs',
      {
        name: 'Refund desk',
        harnessBuildId: harness.harnessBuildId,
        reason,
        settings: {
          instructions: 'Check the date.',
          skillVersionIds: [skill.versionId],
          seedMemoryVersionId: seed.versionId,
          memoryMode: 'on_from_seed',
        },
      },
      engineer,
    ),
  );
  return { model, skill, seed, configured };
}

test('the first author controls archiving, and every pinned resource is required for restore', async () => {
  const { model, skill, seed, configured } = await withResources();
  expect(
    (await engineer.call('POST', sample + '/model-configs/' + model.configId + '/archive')).status,
  ).toBe(403);
  const config = sample + '/harness-configs/' + configured.configId;
  const resources = [
    ['skills', skill, { reason, files: files('Allow ten days.') }],
    ['seed-memories', seed, { reason, text: 'New order' }],
  ] as const;
  for (const [kind, item, edit] of resources) {
    const url = sample + '/' + kind + '/' + item.id;
    await call('POST', url + '/versions', edit);
    expect((await engineer.call('POST', url + '/archive')).status).toBe(409);
  }
  await call('POST', config + '/archive', {}, engineer);
  for (const [kind, item, edit] of resources) {
    const url = sample + '/' + kind + '/' + item.id;
    await call('POST', url + '/archive', {}, engineer);
    expect(await read(sample + '/' + kind)).not.toContainEqual(
      expect.objectContaining({ id: item.id }),
    );
    expect(await read(sample + '/library/' + kind + '/archived')).toContainEqual(
      expect.objectContaining({ id: item.id, ownerId: item.savedById }),
    );
    expect(await read(url)).toMatchObject({ versions: [{ number: 2 }, item] });
    const versions = sample + (kind === 'skills' ? '/skill-versions' : '/seed-memory-versions');
    expect(await read(versions)).not.toContainEqual(item);
    expect(await read(versions + '?history=true')).toContainEqual(item);
    expect((await admin.call('POST', url + '/versions', edit)).status).toBe(404);
    expect((await engineer.call('POST', config + '/restore')).status).toBe(409);
    await call('POST', url + '/restore', {}, engineer);
  }
  expect(await read(sample + '/library/harness-configs/archived')).toContainEqual(
    expect.objectContaining({ id: configured.configId }),
  );
  await call('POST', config + '/restore', {}, engineer);
  expect(await read(config)).toMatchObject({ versions: [configured] });
});

test('copying a selected version starts independent histories with the original pinned files', async () => {
  const { model, skill, seed, configured } = await withResources();
  const target = named.parse(await make(projects, { name: 'Another shop' }));
  const root = projects + '/' + target.id;
  const source = sample + '/harness-configs/' + configured.configId;
  await make(sample + '/skills/' + skill.id + '/versions', { reason, files: files('New terms') });
  await make(sample + '/seed-memories/' + seed.id + '/versions', { reason, text: 'New seed' });
  await make(source + '/versions', {
    baseVersionId: configured.versionId,
    harnessBuildId: configured.harnessBuildId,
    reason,
    settings: { ...configured.settings, instructions: 'Changed' },
  });
  const body = { projectId: target.id, versionId: configured.versionId };
  expect((await engineer.call('POST', source + '/copy', body)).status).toBe(403);
  const copy = harnessConfigVersionSchema.parse(await make(source + '/copy', body));
  expect(copy).toMatchObject({
    name: configured.name,
    number: 1,
    startedFromId: null,
    harnessBuildId: configured.harnessBuildId,
    settings: { instructions: 'Check the date.' },
  });
  expect(copy.ownerId).not.toBe(configured.ownerId);
  expect(copy.settings.skillVersionIds).not.toEqual([skill.versionId]);
  expect(copy.settings.seedMemoryVersionId).not.toBe(seed.versionId);
  const skills = skillSchema.array().parse(await read(root + '/skills'));
  const copied = skills.find((s) => s.versionId === copy.settings.skillVersionIds[0]);
  expect(copied).toMatchObject({ number: 1, files: skill.files, startedFromId: null });
  expect(await read(root + '/seed-memories')).toContainEqual(
    expect.objectContaining({
      versionId: copy.settings.seedMemoryVersionId,
      number: 1,
      text: seed.text,
      startedFromId: null,
    }),
  );
  const pair = modelConfigVersionSchema.parse(
    await make(sample + '/model-configs/' + model.configId + '/copy', {
      projectId: target.id,
      versionId: model.versionId,
    }),
  );
  expect(pair).toMatchObject({
    modelEntryVersionId: model.modelEntryVersionId,
    settings: model.settings,
  });
  expect(
    await make(root + '/resolve-config', {
      modelConfigVersionId: pair.versionId,
      harnessConfigVersionId: copy.versionId,
    }),
  ).toMatchObject({ harnessSettings: copy.settings });
  await make(root + '/skills/' + (copied?.id ?? '') + '/versions', {
    reason,
    files: files('Terms abroad'),
  });
  expect(await read(sample + '/skills/' + skill.id)).toMatchObject({
    number: 2,
    files: files('New terms'),
  });
  expect(
    (await admin.call('POST', source + '/copy', { ...body, versionId: copy.versionId })).status,
  ).toBe(404);
  const own = { projectId: sample.split('/').at(-1) };
  const duplicate = harnessConfigVersionSchema.parse(
    await call(
      'POST',
      source + '/copy',
      {
        ...body,
        ...own,
        name: 'Local copy',
      },
      engineer,
    ),
  );
  expect(duplicate).toMatchObject({ name: 'Local copy', number: 1, settings: configured.settings });
  expect(duplicate.configId).not.toBe(configured.configId);
  for (const [kind, item] of [
    ['skills', skill],
    ['seed-memories', seed],
  ] as const) {
    const duplicate = await call(
      'POST',
      sample + '/' + kind + '/' + item.id + '/copy',
      {
        ...own,
        versionId: item.versionId,
      },
      engineer,
    );
    expect(duplicate).toMatchObject({ name: item.name, number: 1, contentHash: item.contentHash });
    expect(named.parse(duplicate).id).not.toBe(item.id);
  }
});

test('version usage distinguishes saved pins, effective experiment resources and previous deployments', async () => {
  const { model, skill, seed, configured } = await withResources();
  const replacement = skillSchema.parse(
    await make(sample + '/skills/' + skill.id + '/versions', {
      reason,
      files: files('Updated terms'),
    }),
  );
  const experiment = named
    .pick({ id: true })
    .parse(await make(sample + '/experiments', { name: 'Policy checks' }));
  await make(sample + '/experiments/' + experiment.id + '/matrix', {
    modelConfigVersionIds: [model.versionId],
    harnessConfigVersionIds: [configured.versionId],
    settings: { skillVersionIds: [[replacement.versionId]] },
  });
  const live = named.parse(
    await make(sample + '/deployments', {
      modelConfigVersionId: model.versionId,
      harnessConfigVersionId: configured.versionId,
      name: 'Refund policy',
      channel: 'chat',
      enabled: true,
      confirmed: true,
    }),
  );
  const usage = (kind: string, pin: string) =>
    read(sample + '/library/' + kind + '/' + pin + '/usage');
  const current = { ...live, current: true, enabled: true, channel: 'chat' };
  expect(await usage('skills', skill.versionId)).toMatchObject({
    harnesses: [{ versionId: configured.versionId, name: configured.name, number: 1 }],
    experiments: [],
    deployments: [current],
  });
  expect(await usage('skills', replacement.versionId)).toMatchObject({
    harnesses: [],
    experiments: [experiment],
    deployments: [],
  });
  expect(await usage('seed-memories', seed.versionId)).toMatchObject({
    harnesses: [{ versionId: configured.versionId }],
    experiments: [experiment],
    deployments: [current],
  });
  const next = await channelPair(admin, sample, 'New policy');
  await call('PUT', sample + '/deployments/' + live.id, { ...next.pair, confirmed: true });
  for (const [kind, version] of [
    ['model-configs', model],
    ['harness-configs', configured],
  ] as const) {
    await make(sample + '/' + kind + '/' + version.configId + '/archive', {});
    expect(await usage(kind, version.versionId)).toMatchObject({
      deployments: [{ ...live, current: false }],
      experiments: [experiment],
    });
  }
  expect(
    (await admin.call('GET', sample + '/library/skills/' + seed.versionId + '/usage')).status,
  ).toBe(404);
});

test('hand-over transfers archive rights on both configs and retains each version author', async () => {
  const { model, harness } = await channelPair(admin, sample, 'Hand-over');
  const { configured } = await withResources();
  const account = '/api/accounts/' + model.ownerId;
  const items = [
    { kind: 'model_config', id: model.configId },
    { kind: 'harness_config', id: harness.configId },
  ];
  const owned = await read(account + '/owned');
  for (const item of items)
    expect(owned).toHaveProperty('items', expect.arrayContaining([expect.objectContaining(item)]));
  await make(account + '/hand-over', { items, toAccountId: configured.ownerId });
  for (const [kind, version] of [
    ['model-configs', model],
    ['harness-configs', harness],
  ] as const) {
    const url = sample + '/' + kind + '/' + version.configId;
    await call('POST', url + '/archive', {}, engineer);
    expect(await read(url)).toMatchObject({
      ownerId: configured.ownerId,
      savedById: model.ownerId,
    });
  }
});

test('copying pinned resources requires separate destination access and never leaves a partial copy', async () => {
  const { model, configured } = await withResources();
  const target = named.parse(await make(projects, { name: 'Restricted' }));
  const root = projects + '/' + target.id;
  const role = named.parse(
    await make('/api/roles', {
      name: 'Config editor',
      grants: { 'config.view': 'yes', 'config.edit': 'yes' },
    }),
  );
  await call('PUT', root + '/people/' + configured.ownerId, { roles: [role.id] });
  const before = await read(root + '/harness-configs');
  const body = { projectId: target.id };
  expect(
    await engineer.call('POST', sample + '/harness-configs/' + configured.configId + '/copy', body),
  ).toMatchObject({ status: 403, body: { permission: 'profile.edit' } });
  expect(await read(root + '/harness-configs')).toEqual(before);
  expect(
    (await engineer.call('POST', sample + '/model-configs/' + model.configId + '/copy', body))
      .status,
  ).toBe(201);
  expect(
    (await admin.call('POST', root + '/model-configs/' + model.configId + '/copy', body)).status,
  ).toBe(404);
  expect(
    (await admin.call('POST', root + '/model-configs/' + model.configId + '/archive')).status,
  ).toBe(404);
  expect(
    (await admin.call('GET', root + '/library/model-configs/' + model.versionId + '/usage')).status,
  ).toBe(404);
});

test('cleanup protects every pinned version and only admins can delete unused library items', async () => {
  const { model, configured, seed, skill } = await withResources();
  const items = sample + '/items/';
  const config = items + 'harness_config/' + configured.configId;
  const resource = items + 'skill/' + skill.id;
  await make(sample + '/skills/' + skill.id + '/versions', { reason, files: files('New rules') });
  expect((await engineer.call('DELETE', config)).status).toBe(403);
  await call('POST', config + '/archive', {}, engineer);
  expect(await read(sample + '/items?show=archived')).toContainEqual(
    expect.objectContaining({ kind: 'harness_config', id: configured.configId }),
  );
  expect(await admin.call('DELETE', resource)).toMatchObject({
    status: 409,
    body: { dependents: [expect.objectContaining({ name: configured.name })] },
  });
  await call('DELETE', config);
  await call('DELETE', resource);
  await call('DELETE', items + 'seed_memory/' + seed.id);
  await call('DELETE', items + 'model_config/' + model.configId);
  expect((await admin.call('GET', sample + '/skills/' + skill.id)).status).toBe(404);
  expect((await admin.call('GET', sample + '/harness-configs/' + configured.configId)).status).toBe(
    404,
  );
});

test('disabled configs stay editable and readable but cannot be used, even by version ID', async () => {
  const { model, pair } = await channelPair(engineer, sample, 'Availability');
  const item = sample + '/items/model_config/' + model.configId;
  const resolve = () => admin.call('POST', sample + '/resolve-config', pair);
  await call('PUT', item + '/availability', { disabled: true }, engineer);
  expect((await resolve()).status).toBe(400);
  await call('PUT', item + '/name', { name: 'Renamed model' }, engineer);
  expect(await read(sample + '/model-configs')).toContainEqual(
    expect.objectContaining({
      versionId: model.versionId,
      name: 'Renamed model',
      disabled: true,
    }),
  );
  expect(await read(sample + '/model-config-versions')).not.toContainEqual(
    expect.objectContaining({ versionId: model.versionId }),
  );
  await call('POST', item + '/archive', {}, engineer);
  expect((await engineer.call('PUT', item + '/name', { name: 'Hidden' })).status).toBe(409);
  await call('POST', item + '/restore', {}, engineer);
  expect(await read(sample + '/items?show=disabled')).toContainEqual(
    expect.objectContaining({ id: model.configId }),
  );
  await call('PUT', item + '/availability', { disabled: false }, engineer);
  expect((await resolve()).status).toBe(201);
});

test('deployments must be offline for cleanup and their history protects the pinned pair', async () => {
  const { model, pair } = await channelPair(admin, sample, 'Offline');
  const path = sample + '/deployments';
  const { id } = named.parse(
    await make(path, {
      ...pair,
      name: 'Test endpoint',
      channel: 'api',
      enabled: true,
      confirmed: true,
    }),
  );
  const item = sample + '/items/deployment/' + id;
  const config = sample + '/items/model_config/' + model.configId;
  expect((await admin.call('POST', item + '/archive')).status).toBe(409);
  expect((await admin.call('PUT', config + '/availability', { disabled: true })).status).toBe(409);
  await call('PUT', path + '/' + id, { enabled: false, confirmed: true });
  await call('PUT', item + '/name', { name: 'Offline endpoint' });
  await make(item + '/archive', {});
  expect(await read(path)).not.toContainEqual(expect.objectContaining({ id }));
  expect(
    (await admin.call('PUT', path + '/' + id, { enabled: true, confirmed: true })).status,
  ).toBe(409);
  expect(await admin.call('DELETE', config)).toMatchObject({
    status: 409,
    body: {
      dependents: [expect.objectContaining({ name: 'Offline endpoint' })],
    },
  });
  await make(item + '/restore', {});
  expect(await read(path)).toContainEqual(expect.objectContaining({ id, enabled: false }));
  await call('DELETE', item);
  await call('DELETE', config);
});

test('matrix overrides and shared setups keep their resources until both references are removed', async () => {
  const { model, harness } = await channelPair(admin, sample, 'Matrix');
  const skill = skillSchema.parse(
    await make(sample + '/skills', { reason, files: files('Only this experiment') }),
  );
  const { id } = named
    .pick({ id: true })
    .parse(await make(sample + '/experiments', { name: 'Check overrides' }));
  await make(sample + '/experiments/' + id + '/matrix', {
    modelConfigVersionIds: [model.versionId],
    harnessConfigVersionIds: [harness.versionId],
    settings: { skillVersionIds: [[skill.versionId]] },
  });
  const setup = named.parse(
    await make(sample + '/saved-setups', {
      experimentId: id,
      name: 'Shared overrides',
      includeMatrix: true,
    }),
  );
  const item = sample + '/items/skill/' + skill.id;
  const path = sample + '/items/saved_setup/' + setup.id;
  const refusal = await admin.call('DELETE', item);
  expect(refusal.status).toBe(409);
  expect(refusal.body).toHaveProperty(
    'dependents',
    expect.arrayContaining([
      expect.objectContaining({ kind: 'experiment', id }),
      expect.objectContaining({ kind: 'saved_setup', id: setup.id }),
    ]),
  );
  await call('PUT', path + '/availability', { disabled: true });
  expect(await read(sample + '/saved-setups')).not.toContainEqual(expect.objectContaining(setup));
  expect(
    (
      await admin.call('POST', sample + '/experiments', {
        name: 'Unavailable',
        savedSetupId: setup.id,
      })
    ).status,
  ).toBe(404);
  await call('DELETE', sample + '/items/experiment/' + id);
  await make(path + '/archive', {});
  expect((await admin.call('DELETE', item)).status).toBe(409);
  await call('DELETE', path);
  await call('DELETE', item);
});

test('disabled skills and seed memory block selection without losing saved config details', async () => {
  const { model, configured, skill, seed } = await withResources();
  const pair = {
    modelConfigVersionId: model.versionId,
    harnessConfigVersionId: configured.versionId,
  };
  for (const [kind, resource] of [
    ['skill', skill],
    ['seed_memory', seed],
  ] as const) {
    const path = sample + '/items/' + kind + '/' + resource.id + '/availability';
    await call('PUT', path, { disabled: true }, engineer);
    expect((await admin.call('POST', sample + '/resolve-config', pair)).status).toBe(400);
    expect(await read(sample + '/harness-configs/' + configured.configId)).toMatchObject(
      configured,
    );
    await call('PUT', path, { disabled: false }, engineer);
    expect((await admin.call('POST', sample + '/resolve-config', pair)).status).toBe(201);
  }
});
