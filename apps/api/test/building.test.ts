import {
  harnessConfigVersionSchema,
  modelConfigVersionSchema,
  type HarnessConfigVersion,
} from '../src/configs/config.schema.js';
import { adapterListSchema } from '../src/adapters/adapter.schema.js';
import { capabilityVersionSchema } from '../src/capabilities/capabilities.schema.js';
import { z } from 'zod';
import { expect, test } from 'vitest';
import { admin, anyId, engineer, make, named, projects, read, sample } from './project-fixture.js';
const matching = (words: RegExp): unknown => expect.stringMatching(words);
const containing = (words: string): unknown => expect.stringContaining(words);
const including = (items: unknown[]): unknown => expect.arrayContaining(items);
const reason = 'For the returns team';
const folder = (description: string) => [
  {
    path: 'SKILL.md',
    content: '---\nname: returns\ndescription: ' + description + '\n---\nAsk for a receipt.',
  },
  { path: 'notes/policy.md', content: 'Within 30 days.' },
];
const saved = named.extend({ versionId: z.string(), number: z.number() });
test('a skill upload reads the front matter and saves each folder as a new version', async () => {
  const skills = sample + '/skills';
  const first = await make(skills, { files: folder('Accept returns'), reason });
  const { id, versionId } = saved.parse(first);
  expect(first).toMatchObject({
    name: 'returns',
    description: 'Accept returns',
    number: 1,
    files: folder('Accept returns'),
    note: reason,
  });
  const next = await make(skills + '/' + id + '/versions', {
    files: folder('Check returns'),
    reason: 'Policy changed',
  });
  expect(next).toMatchObject({
    id,
    number: 2,
    description: 'Check returns',
    startedFromId: versionId,
  });
  expect(await read(skills)).toContainEqual(next);
  expect(await read(skills + '/' + id)).toMatchObject({ versions: [next, first] });
});
test('invalid skill folders explain what to fix', async () => {
  const file = (content: unknown, path = 'SKILL.md') => ({ path, content });
  for (const [files, problem] of [
    [[], /SKILL.md/],
    [[file('---\ndescription: Returns\n---')], /name/i],
    [[file('---\nname: returns\n---')], /description/i],
    [[file('---\nname: [\n---')], /front matter/i],
    [[...folder('Returns'), file('bad\0', 'example')], /text/i],
    [[...folder('Returns'), file(12, 'other')], /text/i],
    [[...folder('Returns'), file('outside', '../other')], /outside|inside/i],
    [[...folder('Returns'), file('outside', '..\\other')], /outside|inside/i],
  ] as const) {
    const answer = await admin.call('POST', sample + '/skills', { files, reason });
    expect(answer.status).toBe(400);
    expect(JSON.stringify(answer.body)).toMatch(problem);
  }
});
test('seed memory is versioned with its reason and keeps earlier text', async () => {
  const path = sample + '/seed-memories';
  const first = await make(path, { name: 'Shop', text: 'Open on Sunday', reason });
  const { id, versionId } = saved.parse(first);
  const next = await make(path + '/' + id + '/versions', {
    text: 'Closed on Sunday',
    reason: 'Winter hours',
  });
  expect(next).toMatchObject({
    id,
    name: 'Shop',
    number: 2,
    text: 'Closed on Sunday',
    startedFromId: versionId,
    note: 'Winter hours',
  });
  expect(await read(path)).toContainEqual(next);
  expect(await read(path + '/' + id)).toMatchObject({
    versions: [next, { text: 'Open on Sunday', number: 1 }],
  });
});
test('the sample and each new project have their own four starter harness configs', async () => {
  const starters = [
    ['File analysis', 'report'],
    ['Focused business', 'tone'],
    ['Mixed use', 'minutes'],
    ['Coding', 'release'],
  ] as const;
  const ids = new Set<string>();
  const created = projects + '/' + named.parse(await make(projects, { name: 'Fresh team' })).id;
  for (const path of [sample, created]) {
    const harnesses = z.object({
      name: z.string(),
      versionId: z.guid(),
      settings: z.object({
        instructions: z.string().min(1),
        skillVersionIds: z.array(z.guid()).length(1),
        seedMemoryVersionId: z.guid(),
      }),
    });
    const skills = saved.array().parse(await read(path + '/skill-versions'));
    const seeds = saved
      .extend({ text: z.string().min(1) })
      .array()
      .parse(await read(path + '/seed-memory-versions'));
    const configs = z
      .array(z.looseObject({ name: z.string() }))
      .parse(await read(path + '/harness-configs'));
    for (const [name, skill] of starters) {
      const { versionId, settings } = harnesses.parse(configs.find((c) => c.name === name));
      const [skillId = ''] = settings.skillVersionIds;
      expect(skills.find((s) => s.versionId === skillId)?.name).toContain(skill);
      expect(seeds.find((s) => s.versionId === settings.seedMemoryVersionId)?.name).toBe(name);
      ids.add(versionId).add(settings.seedMemoryVersionId).add(skillId);
    }
  }
  expect(ids.size).toBe(24);
});
const buildList = named.extend({ version: z.string() }).array();
async function hermesBuild() {
  const build = buildList
    .parse(await read('/api/harness-builds'))
    .find(({ name }) => name === 'hermes');
  if (!build) throw new Error('Missing Hermes build');
  return build;
}
async function buildWithoutMemory() {
  const adapters = adapterListSchema.parse(await read('/api/adapters'));
  const names = adapters
    .filter((adapter) => adapter.settings.settings['memory_mode']?.support === 'no')
    .map(({ name }) => name);
  const build = buildList
    .parse(await read('/api/harness-builds'))
    .find(({ name }) => names.includes(name));
  if (!build) throw new Error('Missing build without memory');
  return build;
}
test('a matrix explains unsupported memory and labels each selected harness version', async () => {
  const [model] = modelConfigVersionSchema.array().parse(await read(sample + '/model-configs'));
  if (!model) throw new Error('Missing model');
  const harness = async (name: string, harnessBuildId: string, instructions: string) =>
    harnessConfigVersionSchema.parse(
      await make(sample + '/harness-configs', {
        name,
        reason,
        harnessBuildId,
        settings: { instructions },
      }),
    );
  const { id: harnessBuildId } = await hermesBuild();
  const { id: withoutMemory } = await buildWithoutMemory();
  const staff = await harness('Staff', harnessBuildId, 'Check the receipt.');
  const manager = await harness('Manager', harnessBuildId, 'Review the claim.');
  const plain = await harness('Plain', harnessBuildId, '');
  const noMemory = await harness('No memory', withoutMemory, '');
  const { id } = z
    .object({ id: z.guid() })
    .parse(await make(sample + '/experiments', { name: 'Compare instructions' }));
  const address = sample + '/experiments/' + id;
  const before = await read(address);
  const modelConfigVersionIds = [model.versionId];
  expect(
    await make(address + '/matrix/preview', {
      modelConfigVersionIds,
      harnessConfigVersionIds: [staff.versionId, manager.versionId, noMemory.versionId],
      settings: { memoryMode: ['on'] },
    }),
  ).toMatchObject({
    runs: 2,
    matrix: {
      cells: [
        { selected: true },
        { selected: true },
        { selected: false, reason: matching(/memory/i) },
      ],
    },
  });
  expect(await read(address)).toEqual(before);
  await make(address + '/matrix', {
    modelConfigVersionIds,
    harnessConfigVersionIds: [staff.versionId, manager.versionId, plain.versionId],
  });
  expect(await read(address)).toMatchObject({
    review: { comparisons: [{ differences: ['instructions'] }, { differences: ['instructions'] }] },
    plan: { compared: [{ label: containing('Manager v1') }, { label: containing('Plain v1') }] },
  });
});
/** Memory of at most 10 characters for a build without any, only for testing its settings. */
async function withMemory(check: (harnessBuildId: string) => Promise<void>) {
  const build = await buildWithoutMemory();
  const path = '/api/capability-entries/adapter/' + build.name + '/versions';
  const [latest] = capabilityVersionSchema.array().parse(await read(path));
  if (latest?.entry.kind !== 'adapter') throw new Error('Missing adapter');
  const original = latest.entry;
  const save = (entry: typeof original, baseNumber: number) =>
    make(path, { entry, baseNumber, reason });
  await save({ ...original, harness_versions: [build.version + '-second'] }, latest.number);
  await save(
    {
      ...original,
      harness_versions: [build.version],
      settings: {
        ...original.settings,
        memory_mode: {
          support: 'yes',
          applied_by: 'adapter',
          source: 'https://docs.example/memory',
          values: ['on', 'on_from_seed', 'shared', 'off'],
          max_characters: 10,
        },
      },
    },
    latest.number + 1,
  );
  try {
    await check(build.id);
  } finally {
    await save(original, latest.number + 2);
  }
}

test('a harness config and a new version both refuse memory on a build without it', async () => {
  const path = sample + '/harness-configs';
  const { id: harnessBuildId } = await buildWithoutMemory();
  const input = { harnessBuildId, name: 'Memory check', reason };
  const first = harnessConfigVersionSchema.parse(await make(path, input));
  const refusal = {
    status: 400,
    body: {
      refusals: [{ setting: 'memoryMode', reason: matching(/memory/i), instead: 'Use off.' }],
    },
  };
  expect(
    await admin.call('POST', path, { ...input, settings: { memoryMode: 'on' } }),
  ).toMatchObject(refusal);
  expect(
    await admin.call('POST', path + '/' + first.configId + '/versions', {
      baseVersionId: first.versionId,
      harnessBuildId,
      settings: { ...first.settings, memoryMode: 'shared' },
      reason,
    }),
  ).toMatchObject(refusal);
});

test('a harness with memory shares it only when explicitly asked', async () => {
  await withMemory(async (harnessBuildId) => {
    const create = (name: string, settings: object) =>
      make(sample + '/harness-configs', { harnessBuildId, name, reason, settings });
    expect(await create('Default', {})).toMatchObject({ settings: { memoryMode: 'off' } });
    expect(await create('Shared', { memoryMode: 'shared' })).toMatchObject({
      settings: { memoryMode: 'shared' },
      warning: matching(/no verdict/i),
    });
  });
});
test('seed memory names the builds that cannot load it and those it is too long for', async () => {
  const { id: harnessBuildId } = await buildWithoutMemory();
  const { id } = saved.parse(
    await make(sample + '/seed-memories', { name: 'Too long', text: '12345678901', reason }),
  );
  const address = sample + '/seed-memories/' + id;
  expect(await read(address)).toMatchObject({
    harnessSupport: including([
      expect.objectContaining({
        harnessBuildId,
        seedMemory: false,
        skills: true,
        instructions: true,
      }),
    ]),
  });
  await withMemory(async () => {
    expect(await read(address)).toMatchObject({
      harnessSupport: including([
        expect.objectContaining({
          harnessBuildId,
          seedMemory: true,
          maxCharacters: 10,
          overLimit: true,
        }),
      ]),
    });
  });
});

async function starter(name: string) {
  const source = harnessConfigVersionSchema
    .array()
    .parse(await read(sample + '/harness-configs'))
    .find((h) => h.name === name);
  if (!source) throw new Error('Missing starter ' + name);
  return source;
}

function changeInstructions(root: string, version: HarnessConfigVersion, instructions: string) {
  return make(root + '/harness-configs/' + version.configId + '/versions', {
    baseVersionId: version.versionId,
    harnessBuildId: version.harnessBuildId,
    settings: { ...version.settings, instructions },
    reason,
  });
}

test('copying an earlier harness version takes its pinned instructions, skill and seed into the destination', async () => {
  const { id: projectId } = named.parse(await make(projects, { name: 'Copy destination' }));
  const there = projects + '/' + projectId;
  const coding = await starter('Coding');
  const source = harnessConfigVersionSchema.parse(
    await make(sample + '/harness-configs', {
      name: 'Releases',
      harnessBuildId: coding.harnessBuildId,
      settings: coding.settings,
      reason,
    }),
  );
  await changeInstructions(sample, source, 'Changed before copying');
  const path = sample + '/harness-configs/' + source.configId;
  const body = { projectId, versionId: source.versionId };
  expect(await engineer.call('POST', path + '/copy', body)).toMatchObject({
    status: 403,
    body: { permission: 'config.edit' },
  });
  const copy = harnessConfigVersionSchema.parse(await make(path + '/copy', body));
  expect(copy.configId).not.toBe(source.configId);
  expect(copy.settings.skillVersionIds).not.toEqual(source.settings.skillVersionIds);
  expect(copy.settings.seedMemoryVersionId).not.toBe(source.settings.seedMemoryVersionId);
  expect(copy.settings.instructions).toContain('codebase');
  expect(await read(there + '/skill-versions')).toEqual(
    including([
      expect.objectContaining({
        name: 'prepare-release',
        versionId: copy.settings.skillVersionIds[0],
      }),
    ]),
  );
  expect(await read(there + '/seed-memory-versions')).toEqual(
    including([
      expect.objectContaining({ text: anyId, versionId: copy.settings.seedMemoryVersionId }),
    ]),
  );
  await changeInstructions(there, copy, 'Changed copy');
  expect(await read(path)).toMatchObject({
    settings: { instructions: 'Changed before copying' },
  });
});
test('copying a harness without instructions or resources keeps the explicit choice', async () => {
  const settings = { instructions: '', seedMemoryVersionId: null, skillVersionIds: [] };
  const first = harnessConfigVersionSchema.parse(
    await make(sample + '/harness-configs', {
      name: 'Without instructions',
      harnessBuildId: (await hermesBuild()).id,
      reason,
      settings,
    }),
  );
  const { id: projectId } = named.parse(await make(projects, { name: 'Claims destination' }));
  const copy = harnessConfigVersionSchema.parse(
    await make(sample + '/harness-configs/' + first.configId + '/copy', { projectId }),
  );
  expect(copy.settings).toMatchObject(settings);
});
test('harness, seed and skill copies can be edited without affecting the source', async () => {
  const { id: projectId } = named.parse(await make(projects, { name: 'Copy parts' }));
  const destination = projects + '/' + projectId;
  const skill = saved.parse(await make(sample + '/skills', { files: folder('Original'), reason }));
  const seed = saved.parse(
    await make(sample + '/seed-memories', { name: 'Return period', text: '30 days', reason }),
  );
  const harness = harnessConfigVersionSchema.parse(
    await make(sample + '/harness-configs', {
      name: 'Policy',
      harnessBuildId: (await hermesBuild()).id,
      settings: {
        instructions: 'Apply',
        seedMemoryVersionId: seed.versionId,
        skillVersionIds: [skill.versionId],
      },
      reason,
    }),
  );
  const path = sample + '/harness-configs/' + harness.configId;
  const before = await read(path);
  const copy = harnessConfigVersionSchema.parse(await make(path + '/copy', { projectId }));
  expect(copy.versionId).not.toBe(harness.versionId);
  expect(copy.name).toBe(harness.name);
  expect(await read(destination + '/skill-versions')).toEqual(
    including([
      expect.objectContaining({
        description: 'Original',
        versionId: copy.settings.skillVersionIds[0],
      }),
    ]),
  );
  expect(await read(destination + '/seed-memory-versions')).toEqual(
    including([
      expect.objectContaining({ text: '30 days', versionId: copy.settings.seedMemoryVersionId }),
    ]),
  );
  await changeInstructions(destination, copy, 'Discuss');
  expect(await read(path)).toEqual(before);
  for (const [kind, item, change] of [
    ['skills', skill, { files: folder('New') }],
    ['seed-memories', seed, { text: '60 days' }],
  ] as const) {
    const path = sample + '/' + kind + '/' + item.id;
    const before = await read(path);
    expect(await engineer.call('POST', path + '/copy', { projectId })).toMatchObject({
      status: 403,
      body: { permission: 'profile.edit' },
    });
    const copy = saved.parse(await make(path + '/copy', { projectId }));
    expect(copy.versionId).not.toBe(item.versionId);
    expect(copy.name).toBe(item.name);
    const there = destination + '/' + kind + '/' + copy.id;
    await make(there + '/versions', { ...change, reason });
    expect(await read(path)).toEqual(before);
  }
});
test('a harness copy is independent even when its starter name is in use', async () => {
  const { id: projectId } = named.parse(await make(projects, { name: 'Starter copies' }));
  const source = await starter('Focused business');
  const url = sample + '/harness-configs/' + source.configId;
  const copy = harnessConfigVersionSchema.parse(await make(url + '/copy', { projectId }));
  expect(copy.configId).not.toBe(source.configId);
  await changeInstructions(projects + '/' + projectId, copy, 'Local');
  expect(await read(url)).toMatchObject({
    settings: { instructions: containing('online shop') },
  });
});
