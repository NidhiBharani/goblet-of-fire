import { expect, test } from 'vitest';
import { z } from 'zod';
import { modelSchema } from '../src/models/models.schema.js';
import { admin, anyId, engineer, make, named, projects, read, sample } from './project-fixture.js';

const reason = 'Compare small outputs';
const matching = (pattern: RegExp): unknown => expect.stringMatching(pattern);
const saved = z.object({ versionId: z.guid(), configId: z.guid() });

async function parts() {
  const [entry] = modelSchema.array().parse(await read('/api/model-entries'));
  const build = named
    .array()
    .parse(await read('/api/harness-builds'))
    .find((b) => b.name === 'hermes');
  if (!entry || !build) throw new Error('Missing test model or build');
  return { entry, modelEntryVersionId: entry.currentVersion.id, harnessBuildId: build.id };
}

test('new model configs default to 64 Ki tokens while explicit provider defaults are preserved', async () => {
  const { modelEntryVersionId } = await parts();
  const input = { modelEntryVersionId, reason };
  expect(await make(sample + '/model-configs', { ...input, name: 'Default output' })).toMatchObject(
    { settings: { maxOutputTokens: 65536 } },
  );
  expect(
    await make(sample + '/model-configs', {
      ...input,
      name: 'Provider output',
      settings: { maxOutputTokens: null },
    }),
  ).toMatchObject({ settings: { maxOutputTokens: null } });
});

test('a project selects two independently saved versions with inline instructions', async () => {
  const { modelEntryVersionId, harnessBuildId } = await parts();
  const model = await make(sample + '/model-configs', {
    name: 'Brief',
    modelEntryVersionId,
    reason,
    settings: { maxOutputTokens: 500 },
  });
  const harness = await make(sample + '/harness-configs', {
    name: 'Shop',
    harnessBuildId,
    reason,
    settings: { instructions: 'Check the receipt.', stepBudget: 8 },
  });
  expect(model).toMatchObject({
    number: 1,
    modelEntryVersionId,
    note: reason,
    ownerId: anyId,
    savedById: anyId,
    settings: { temperature: null, thinkingEffort: null, maxOutputTokens: 500 },
  });
  expect(harness).toMatchObject({
    number: 1,
    harnessBuildId,
    note: reason,
    ownerId: anyId,
    savedById: anyId,
    settings: {
      instructions: 'Check the receipt.',
      stepBudget: 8,
      skillVersionIds: [],
      seedMemoryVersionId: null,
    },
  });
  const pair = {
    modelConfigVersionId: saved.parse(model).versionId,
    harnessConfigVersionId: saved.parse(harness).versionId,
  };
  expect(await make(sample + '/resolve-config', pair)).toMatchObject({
    ...pair,
    modelEntryVersionId,
    harnessBuildId,
    modelSettings: { maxOutputTokens: 500 },
    harnessSettings: { instructions: 'Check the receipt.', stepBudget: 8 },
    versions: { modelEntryVersionId },
  });
});

test('both histories remain immutable and only one edit of the same base wins', async () => {
  const { modelEntryVersionId, harnessBuildId } = await parts();
  for (const [kind, pin, settings] of [
    ['model', { modelEntryVersionId }, { maxOutputTokens: 256 }],
    ['harness', { harnessBuildId }, { stepBudget: 4 }],
  ] as const) {
    const path = sample + '/' + kind + '-configs';
    const versions = sample + '/' + kind + '-config-versions';
    const first = await make(path, { name: 'History', reason, ...pin });
    const base = saved.extend({ settings: z.record(z.string(), z.json()) }).parse(first);
    const detail = path + '/' + base.configId;
    const edit = (note: string) =>
      admin.call('POST', detail + '/versions', {
        ...pin,
        settings: { ...base.settings, ...settings },
        reason: note,
        baseVersionId: base.versionId,
      });
    const answers = await Promise.all([edit('Shorter'), edit('Smaller')]);
    expect(answers.map((a) => a.status).sort()).toEqual([201, 409]);
    const next = answers.find((a) => a.status === 201)?.body;
    expect(next).toMatchObject({ number: 2, startedFromId: base.versionId, ...pin, settings });
    expect(await read(versions + '/' + base.versionId)).toEqual(first);
    expect(await read(detail)).toMatchObject({ versions: [next, first] });
    expect(await read(versions)).toEqual(expect.arrayContaining([first, next]));
    expect(await read(path)).toContainEqual(next);
    expect(await read(path)).not.toContainEqual(first);
  }
});

test('effective identity ignores disabled skill selections while keeping distinct active setups', async () => {
  const { modelEntryVersionId, harnessBuildId } = await parts();
  const model = saved.parse(
    await make(sample + '/model-configs', { name: 'Short', reason, modelEntryVersionId }),
  );
  const harness = saved.parse(
    await make(sample + '/harness-configs', { name: 'Defaults', reason, harnessBuildId }),
  );
  const skill = z.object({ versionId: z.guid() }).parse(
    await make(sample + '/skills', {
      reason,
      files: [
        {
          path: 'SKILL.md',
          content: '---\nname: shop\ndescription: Store policy\n---\nAsk for a receipt.',
        },
      ],
    }),
  );
  const resolve = async (overrides: object) =>
    z
      .object({
        contentHash: z.string(),
        harnessSettings: z.object({ skillVersionIds: z.string().array() }),
      })
      .parse(
        await make(sample + '/resolve-config', {
          modelConfigVersionId: model.versionId,
          harnessConfigVersionId: harness.versionId,
          overrides,
        }),
      );
  const noSkills = await resolve({ skills: 'off' });
  const disabled = await resolve({ skills: 'off', skillVersionIds: [skill.versionId] });
  expect(disabled.contentHash).toEqual(noSkills.contentHash);
  const active = await resolve({ skills: 'profile_only', skillVersionIds: [skill.versionId] });
  expect(active.harnessSettings.skillVersionIds).toEqual([skill.versionId]);
  expect(active.contentHash).not.toEqual(noSkills.contentHash);
});

test('an edited catalog keeps the selected model limits, flags proxy drift and honours disablement', async () => {
  const { entry, harnessBuildId } = await parts();
  const catalog = '/api/model-entries/' + entry.id;
  const edit = async (baseVersionId: string, realModel: string, maxOutputTokens: number) =>
    z.object({ id: z.guid() }).parse(
      await make(catalog + '/versions', {
        baseVersionId,
        reason,
        content: { ...entry.currentVersion.content, realModel, maxOutputTokens },
      }),
    );
  const pin = await edit(entry.currentVersion.id, 'original', 800);
  const model = saved.parse(
    await make(sample + '/model-configs', {
      name: 'Pinned',
      modelEntryVersionId: pin.id,
      reason,
      settings: { maxOutputTokens: 750 },
    }),
  );
  const harness = saved.parse(
    await make(sample + '/harness-configs', { name: 'Plain', harnessBuildId, reason }),
  );
  const pair = { modelConfigVersionId: model.versionId, harnessConfigVersionId: harness.versionId };
  await edit(pin.id, 'replacement', 1600);
  const warning: unknown = expect.stringMatching(/original.*replacement/);
  expect(await read(sample + '/model-config-versions/' + model.versionId)).toMatchObject({
    modelEntryVersionId: pin.id,
    realModel: 'original',
    warning,
  });
  expect(await make(sample + '/resolve-config', pair)).toMatchObject({
    versions: { modelEntryVersionId: pin.id },
    warnings: [warning],
    settings: { maxOutputTokens: 750 },
  });
  expect(
    await admin.call('POST', sample + '/resolve-config', {
      ...pair,
      overrides: { maxOutputTokens: 900 },
    }),
  ).toMatchObject({ status: 400, body: { message: matching(/800/) } });
  await make(catalog + '/disable', {});
  try {
    expect(await admin.call('POST', sample + '/resolve-config', pair)).toMatchObject({
      status: 400,
      body: { message: matching(/disabled.*approved/i) },
    });
  } finally {
    await make(catalog + '/approve', {});
    await make(catalog + '/restore', { versionId: entry.currentVersion.id, reason });
  }
});

test('project permissions and resource scope hold on create, read, edit and overrides', async () => {
  const other = projects + '/' + named.parse(await make(projects, { name: 'Separate' })).id;
  const { modelEntryVersionId, harnessBuildId } = await parts();
  const modelInput = { name: 'Fast', modelEntryVersionId, reason };
  const harnessInput = { name: 'Careful', harnessBuildId, reason };
  const model = saved.parse(await make(sample + '/model-configs', modelInput));
  const harness = saved.parse(await make(sample + '/harness-configs', harnessInput));
  const pair = { modelConfigVersionId: model.versionId, harnessConfigVersionId: harness.versionId };
  await admin.ok(400, 'POST', other + '/resolve-config', pair);
  for (const [kind, input, pin] of [
    ['model', modelInput, model],
    ['harness', harnessInput, harness],
  ] as const) {
    const root = other + '/' + kind + '-configs';
    await engineer.ok(403, 'GET', root);
    await engineer.ok(403, 'POST', root, input);
    await admin.ok(404, 'GET', root + '/' + pin.configId);
    await admin.ok(404, 'GET', other + '/' + kind + '-config-versions/' + pin.versionId);
  }
  const resource = z.object({ versionId: z.guid() });
  const skill = resource.parse(
    await make(other + '/skills', {
      reason,
      files: [
        {
          path: 'SKILL.md',
          content: '---\nname: other\ndescription: Foreign skill\n---\nRead a receipt.',
        },
      ],
    }),
  );
  const seed = resource.parse(
    await make(other + '/seed-memories', { name: 'Hours', reason, text: 'Open today' }),
  );
  for (const settings of [
    { skillVersionIds: [skill.versionId] },
    { seedMemoryVersionId: seed.versionId, memoryMode: 'on_from_seed' },
  ]) {
    await admin.ok(400, 'POST', sample + '/harness-configs', { ...harnessInput, settings });
    await admin.ok(400, 'POST', sample + '/resolve-config', { ...pair, overrides: settings });
  }
});

test('components and overrides explain unsupported settings before execution', async () => {
  const { modelEntryVersionId, harnessBuildId } = await parts();
  const input = { name: 'Validated', reason };
  const model = saved.parse(
    await make(sample + '/model-configs', { ...input, modelEntryVersionId }),
  );
  const harness = saved.parse(
    await make(sample + '/harness-configs', { ...input, harnessBuildId }),
  );
  const pair = { modelConfigVersionId: model.versionId, harnessConfigVersionId: harness.versionId };
  const large = z
    .object({ versionId: z.guid() })
    .parse(await make(sample + '/seed-memories', { ...input, text: 'x'.repeat(2201) }));
  for (const [kind, settings, pattern] of [
    ['harness', { memoryMode: 'on_from_seed' }, /seed memory/i],
    [
      'harness',
      { memoryMode: 'on_from_seed', seedMemoryVersionId: large.versionId },
      /2200|2,200/i,
    ],
    ['harness', { tools: ['web_search'] }, /tools/i],
    ['harness', { tokenBudget: 500001 }, /500,000/],
    ['model', { maxOutputTokens: 500000 }, /max output tokens/i],
    ['model', { thinkingEffort: 'nonexistent' }, /thinking effort/i],
  ] as const) {
    const pin = kind === 'harness' ? { harnessBuildId } : { modelEntryVersionId };
    const invalid = { status: 400, body: { message: matching(pattern) } };
    expect(
      await admin.call('POST', sample + '/' + kind + '-configs', { ...input, ...pin, settings }),
    ).toMatchObject(invalid);
    expect(
      await admin.call('POST', sample + '/resolve-config', { ...pair, overrides: settings }),
    ).toMatchObject(invalid);
  }
  const modelBody = { ...input, modelEntryVersionId };
  const harnessBody = { ...input, harnessBuildId };
  for (const [kind, body] of [
    ['model', { ...modelBody, reason: ' ' }],
    ['harness', { ...harnessBody, reason: ' ' }],
    ['model', { ...modelBody, settings: { temperature: 'hot' } }],
    ['model', { ...modelBody, settings: { temperature: -0.1 } }],
    ['model', { ...modelBody, settings: { maxOutputTokens: 0 } }],
    ['harness', { ...harnessBody, settings: { stepBudget: null } }],
    ['harness', { ...harnessBody, settings: { stepBudget: 1.5 } }],
    ['harness', { ...harnessBody, settings: { tokenBudget: '5000' } }],
    ['harness', { ...harnessBody, settings: { colour: 'red' } }],
  ] as const)
    await admin.ok(400, 'POST', sample + '/' + kind + '-configs', body);
  await admin.ok(400, 'POST', sample + '/model-configs', {
    ...input,
    modelEntryVersionId: harnessBuildId,
  });
  await admin.ok(400, 'POST', sample + '/harness-configs', {
    ...input,
    harnessBuildId: modelEntryVersionId,
  });
});

test('a viewer can resolve pinned resources and private choices without publishing or editing', async () => {
  const { modelEntryVersionId, harnessBuildId } = await parts();
  const { account } = z
    .object({ account: named })
    .parse(await engineer.read('GET', '/api/session'));
  const project = named.parse(await make(projects, { name: 'Private choices' }));
  const root = projects + '/' + project.id;
  const role = named.parse(
    await make('/api/roles', {
      name: 'Experiment runner',
      grants: { 'project.view': 'yes', 'config.view': 'yes', 'experiment.run': 'yes' },
    }),
  );
  expect(
    (await admin.call('PUT', root + '/people/' + account.id, { roles: [role.id] })).status,
  ).toBeLessThan(300);
  const seed = named
    .extend({ versionId: z.guid() })
    .parse(await make(root + '/seed-memories', { name: 'Hours', reason, text: 'Open today' }));
  const model = saved.parse(
    await make(root + '/model-configs', { name: 'Fast', modelEntryVersionId, reason }),
  );
  const input = {
    name: 'Original',
    reason,
    harnessBuildId,
    settings: { memoryMode: 'on_from_seed', seedMemoryVersionId: seed.versionId },
  };
  const harness = await make(root + '/harness-configs', input);
  const { versionId, configId, settings } = saved
    .extend({ settings: z.record(z.string(), z.json()) })
    .parse(harness);
  await make(root + '/seed-memories/' + seed.id + '/versions', { reason, text: 'Closed' });
  const pair = {
    modelConfigVersionId: model.versionId,
    harnessConfigVersionId: versionId,
    overrides: { instructions: 'Privately adjusted' },
  };
  expect(await engineer.call('POST', root + '/resolve-config', pair)).toMatchObject({
    status: 201,
    body: {
      harnessSettings: { seedMemoryVersionId: seed.versionId, instructions: 'Privately adjusted' },
    },
  });
  await engineer.ok(403, 'POST', root + '/harness-configs', input);
  await engineer.ok(403, 'POST', root + '/harness-configs/' + configId + '/versions', {
    harnessBuildId,
    baseVersionId: versionId,
    settings,
    reason,
  });
  expect(await read(root + '/harness-config-versions')).toContainEqual(harness);
  expect(JSON.stringify(await read(root + '/harness-config-versions'))).not.toContain(
    'Privately adjusted',
  );
});

test('catalog and adapter usage name saved components independently', async () => {
  const { entry, modelEntryVersionId, harnessBuildId } = await parts();
  const model = saved.parse(
    await make(sample + '/model-configs', { name: 'Entry usage', modelEntryVersionId, reason }),
  );
  const harness = saved.parse(
    await make(sample + '/harness-configs', { name: 'Build usage', harnessBuildId, reason }),
  );
  const catalog = z
    .object({ configs: named.array() })
    .parse(await read('/api/model-entries/' + entry.id));
  expect(catalog.configs).toContainEqual({ id: model.configId, name: 'Entry usage' });
  const adapters = z
    .object({
      builds: z
        .object({
          id: z.guid(),
          usedBy: z.object({ name: z.string(), configId: z.guid() }).array(),
        })
        .array(),
    })
    .array()
    .parse(await read('/api/adapters'));
  expect(
    adapters.flatMap((a) => a.builds).find((b) => b.id === harnessBuildId)?.usedBy,
  ).toContainEqual({ configId: harness.configId, name: 'Build usage' });
});

test('harness choices include earlier skill and seed versions only in their own project', async () => {
  const root = projects + '/' + named.parse(await make(projects, { name: 'Private resources' })).id;
  for (const [list, resource, content] of [
    [
      'skill-versions',
      'skills',
      {
        files: [
          {
            path: 'SKILL.md',
            content: '---\nname: closing\ndescription: Store\n---\nCheck the time.',
          },
        ],
      },
    ],
    ['seed-memory-versions', 'seed-memories', { text: 'We close at six.' }],
  ] as const) {
    const path = root + '/' + resource;
    const first = await make(path, {
      reason,
      ...content,
      ...(resource === 'skills' ? {} : { name: 'Closing time' }),
    });
    const second = await make(path + '/' + named.parse(first).id + '/versions', {
      reason: 'Confirm',
      ...content,
    });
    expect(await read(root + '/' + list)).toEqual(expect.arrayContaining([first, second]));
    expect(await read(sample + '/' + list)).not.toContainEqual(first);
    await engineer.ok(403, 'GET', root + '/' + list);
    await engineer.ok(200, 'GET', sample + '/' + list);
  }
});

test('model and harness drafts remain private and preserve the edit until an explicit publish', async () => {
  const { modelEntryVersionId, harnessBuildId } = await parts();
  for (const [kind, path, pin, changed] of [
    ['model_config', 'model-configs', { modelEntryVersionId }, { maxOutputTokens: 32 }],
    ['harness_config', 'harness-configs', { harnessBuildId }, { instructions: 'Check receipts.' }],
  ] as const) {
    const item = saved
      .extend({ settings: z.record(z.string(), z.json()) })
      .parse(await make(sample + '/' + path, { ...pin, reason, name: 'Working copy' }));
    const drafts = sample + '/drafts';
    const draft = z
      .object({ id: z.guid() })
      .parse(await make(drafts, { kind, fromVersionId: item.versionId }));
    const url = drafts + '/' + draft.id;
    const body = { ...pin, settings: { ...item.settings, ...changed } };
    expect(await admin.call('PUT', url, body)).toMatchObject({
      status: 200,
      body: { content: body },
    });
    await engineer.ok(404, 'GET', url);
    expect(await read(url + '/review')).toMatchObject({
      newer: null,
      effect: { kind: 'new_runs' },
    });
    expect(await read(sample + '/' + path + '/' + item.configId)).toMatchObject({
      number: 1,
      settings: item.settings,
    });
    const other = saved.parse(
      await make(sample + '/' + path + '/' + item.configId + '/versions', {
        ...pin,
        settings: item.settings,
        baseVersionId: item.versionId,
        reason: 'Concurrent edit',
      }),
    );
    await admin.ok(409, 'POST', url + '/save', { seenVersionId: item.versionId, reason });
    expect(await make(url + '/save', { seenVersionId: other.versionId, reason })).toMatchObject({
      number: 3,
      startedFromId: item.versionId,
      settings: changed,
    });
    await admin.ok(404, 'GET', url);
  }
});

test('version 3 can start at version 1 only within the same config and with version 2 current', async () => {
  const { modelEntryVersionId, harnessBuildId } = await parts();
  for (const [kind, pin] of [
    ['model', { modelEntryVersionId }],
    ['harness', { harnessBuildId }],
  ] as const) {
    const path = sample + '/' + kind + '-configs';
    const create = async (name: string) =>
      saved
        .extend({ settings: z.record(z.string(), z.json()) })
        .parse(await make(path, { name, ...pin, reason }));
    const first = await create('Original changes');
    const unrelated = await create('Separate origin');
    const versions = path + '/' + first.configId + '/versions';
    const update = { ...pin, settings: first.settings, reason, baseVersionId: first.versionId };
    const second = saved.parse(await make(versions, update));
    const fork = { ...update, baseVersionId: second.versionId, basedOnVersionId: first.versionId };
    await admin.ok(400, 'POST', versions, { ...fork, basedOnVersionId: unrelated.versionId });
    expect(await make(versions, fork)).toMatchObject({ number: 3, startedFromId: first.versionId });
    await admin.ok(409, 'POST', versions, fork);
  }
});

test('a saved timeout follows the model and an experiment can restore the proxy default', async () => {
  const { modelEntryVersionId, harnessBuildId } = await parts();
  const path = sample + '/model-configs';
  const input = { name: 'Long replies', modelEntryVersionId, reason };
  for (const timeoutSeconds of [0, -1, 1.2, 2_000_001]) {
    await admin.ok(400, 'POST', path, { ...input, settings: { timeoutSeconds } });
  }
  const model = saved.parse(await make(path, { ...input, settings: { timeoutSeconds: 3600 } }));
  const harness = saved.parse(
    await make(sample + '/harness-configs', {
      name: 'Patient',
      harnessBuildId,
      reason,
      settings: {},
    }),
  );
  const pair = { modelConfigVersionId: model.versionId, harnessConfigVersionId: harness.versionId };
  const resolve = (overrides = {}) => make(sample + '/resolve-config', { ...pair, overrides });
  expect(await resolve()).toMatchObject({ settings: { timeoutSeconds: 3600 } });
  expect(await resolve({ timeoutSeconds: 60 })).toMatchObject({ settings: { timeoutSeconds: 60 } });
  expect(await resolve({ timeoutSeconds: null })).toMatchObject({
    settings: { timeoutSeconds: null },
  });
  expect(await resolve()).toMatchObject({ settings: { timeoutSeconds: 3600 } });
});
