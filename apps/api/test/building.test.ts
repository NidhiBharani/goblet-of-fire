import {
  harnessConfigVersionSchema,
  modelConfigVersionSchema,
  type HarnessConfigVersion,
} from '../src/configs/config.schema.js';
import { adapterListSchema } from '../src/adapters/adapter.schema.js';
import { capabilityVersionSchema } from '../src/capabilities/capabilities.schema.js';
import { z } from 'zod';
import type { Visitor } from './platform.js';
import { expect, test } from 'vitest';
import {
  admin,
  anyId,
  call,
  engineer,
  make,
  named,
  projects,
  read,
  sample,
} from './project-fixture.js';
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
async function otherLegacyProject() {
  const other = named
    .array()
    .parse(await read(projects))
    .find((p) => p.name === 'Other project');
  if (!other) throw new Error('Missing other project');
  return projects + '/' + other.id;
}
test('a profile keeps the skill and seed memory versions it named, all in its project', async () => {
  const skill = saved.parse(await make(sample + '/skills', { files: folder('First'), reason }));
  const seed = saved.parse(
    await make(sample + '/seed-memories', { name: 'Hours', text: 'Open', reason }),
  );
  const content = {
    instructions: 'Ask for a receipt',
    skillVersionIds: [skill.versionId],
    seedMemoryVersionId: seed.versionId,
  };
  const first = await make(sample + '/profiles', {
    name: 'Returns',
    harnessName: 'hermes',
    ...content,
    reason,
  });
  const { id, versionId } = saved.parse(first);
  const path = sample + '/profiles/' + id;
  const revisedSkill = saved.parse(
    await make(sample + '/skills/' + skill.id + '/versions', { files: folder('Last'), reason }),
  );
  const revisedSeed = saved.parse(
    await make(sample + '/seed-memories/' + seed.id + '/versions', { text: 'Closed', reason }),
  );
  const next = await make(path + '/versions', {
    ...content,
    skillVersionIds: [revisedSkill.versionId],
    seedMemoryVersionId: revisedSeed.versionId,
    reason,
  });
  expect(next).toMatchObject({
    number: 2,
    startedFromId: versionId,
    skills: [{ description: 'Last' }],
    seedMemory: { text: 'Closed' },
  });
  expect(await read(path)).toMatchObject({
    versions: [
      next,
      { ...content, skills: [{ description: 'First' }], seedMemory: { text: 'Open' } },
    ],
  });
  const other = await otherLegacyProject();
  for (const wrong of [
    { skillVersionIds: [skill.versionId] },
    { seedMemoryVersionId: seed.versionId },
  ]) {
    expect(
      (
        await admin.call('POST', other + '/profiles', {
          name: 'Outside',
          harnessName: 'hermes',
          instructions: 'Ask',
          ...wrong,
          reason,
        })
      ).status,
    ).toBe(400);
  }
  for (const [kind, item] of [
    ['skills', skill],
    ['seed-memories', seed],
    ['profiles', { id }],
  ] as const) {
    expect((await admin.call('GET', other + '/' + kind + '/' + item.id)).status).toBe(404);
  }
});
test('the sample and each new project have their own four starter harness configs without agents', async () => {
  const starters = [
    ['File analysis', 'report'],
    ['Focused business', 'tone'],
    ['Mixed use', 'minutes'],
    ['Coding', 'release'],
  ] as const;
  const ids = new Set<string>();
  const created = projects + '/' + named.parse(await make(projects, { name: 'Fresh team' })).id;
  for (const path of [sample, created]) {
    expect(await read(path + '/agents')).toEqual([]);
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
test('a new profile can start from a house template even after the original changes', async () => {
  const path = sample + '/profiles';
  const coding = saved
    .array()
    .parse(await read(path))
    .find((p) => p.name === 'Coding');
  if (!coding) throw new Error('No starter');
  await make(path + '/' + coding.id + '/versions', { instructions: 'Changed', reason });
  const created = await make(path, {
    name: 'Release team',
    harnessName: 'hermes',
    starter: 'Coding',
    reason,
  });
  expect(created).toMatchObject({
    name: 'Release team',
    number: 1,
    instructions: containing('codebase'),
    skills: [{ name: 'prepare-release' }],
    seedMemory: { text: anyId },
  });
});
test('even admins cannot create standalone agents', async () => {
  const [profile] = named.array().parse(await read(sample + '/profiles'));
  expect(
    (await admin.call('POST', sample + '/agents', { name: 'Billing', profileId: profile?.id }))
      .status,
  ).toBe(404);
});
const config = z.object({
  configId: z.string(),
  versionId: z.string(),
  harnessBuildId: z.string(),
  modelEntryId: z.string(),
  settings: z.record(z.string(), z.unknown()),
});
let unsupportedId: string | undefined;
async function hermesParts() {
  const [house] = config.array().parse(await read(sample + '/config-versions'));
  if (!house) throw new Error('Missing House config');
  return { harnessBuildId: house.harnessBuildId, modelEntryId: house.modelEntryId };
}
async function parts() {
  const [house] = z
    .object({ harnessBuildId: z.string(), modelEntryId: z.string() })
    .array()
    .parse(await read(sample + '/config-versions'));
  if (!house) throw new Error('Missing house config');
  if (unsupportedId) return { ...house, harnessBuildId: unsupportedId };
  const builds = z
    .array(z.object({ id: z.string(), name: z.string() }))
    .parse(await read('/api/harness-builds'));
  const adapters = adapterListSchema.parse(await read('/api/adapters'));
  const unsupported = builds.find((build) =>
    adapters.some(
      (adapter) =>
        adapter.name === build.name && adapter.settings.settings['memory_mode']?.support === 'no',
    ),
  );
  if (!unsupported) throw new Error('Missing build without memory');
  unsupportedId = unsupported.id;
  return { ...house, harnessBuildId: unsupportedId };
}

test('an Engineer can pin an exact profile across compatible builds and opt out in a new version', async () => {
  const profiles = sample + '/profiles';
  const profile = {
    name: 'Returns desk',
    instructions: 'Require a receipt',
    harnessName: 'hermes',
    reason,
  };
  const first = saved
    .extend({ harnessName: z.literal('hermes') })
    .parse(await call('POST', profiles, profile, engineer));
  const next = saved.parse(
    await call(
      'POST',
      profiles + '/' + first.id + '/versions',
      {
        instructions: 'Allow exchanges',
        reason,
      },
      engineer,
    ),
  );
  const [old, current] = named
    .array()
    .parse(await read('/api/harness-builds'))
    .filter((b) => b.name === 'hermes');
  if (!old || !current) throw new Error('Expected two Hermes builds');
  const path = sample + '/configs';
  const pinned = { mode: 'named', profileVersionId: first.versionId };
  const input = {
    ...(await parts()),
    harnessBuildId: old.id,
    reason,
    settings: { profiles: pinned, memoryMode: 'off', tools: ['files'], skills: 'off' },
  };
  const one = config.parse(await call('POST', path, { ...input, name: 'Desk' }, engineer));
  const versions = path + '/' + one.configId + '/versions';
  const change = {
    ...input,
    configVersionId: one.versionId,
    harnessBuildId: current.id,
    settings: one.settings,
  };
  const omitted = { ...one.settings };
  delete omitted.profiles;
  expect((await engineer.call('POST', versions, { ...change, settings: omitted })).status).toBe(
    400,
  );
  const two = config.parse(await call('POST', versions, change, engineer));
  expect(two.settings.profiles).toEqual(pinned);
  const revised = { mode: 'named', profileVersionId: next.versionId };
  const three = config.parse(
    await call(
      'POST',
      versions,
      {
        ...change,
        configVersionId: two.versionId,
        settings: { ...one.settings, profiles: revised },
      },
      engineer,
    ),
  );
  expect(
    await read(sample + '/config-differences?from=' + two.versionId + '&to=' + three.versionId),
  ).toMatchObject({
    finding: 'one difference',
    differences: [{ part: 'profiles', from: pinned, to: revised }],
  });
  expect(
    await call(
      'POST',
      versions,
      {
        ...change,
        configVersionId: three.versionId,
        settings: { ...one.settings, profiles: { mode: 'none' } },
      },
      engineer,
    ),
  ).toMatchObject({
    number: 4,
    settings: { ...one.settings, profiles: { mode: 'none' } },
  });
  expect(await read(sample + '/config-versions/' + one.versionId)).toMatchObject({
    settings: input.settings,
  });
});
test('a config refuses another harness, incompatible builds, unscoped choices and another project', async () => {
  const path = sample + '/configs';
  const setup = await parts();
  const build = named
    .array()
    .parse(await read('/api/harness-builds'))
    .find((b) => b.id === setup.harnessBuildId);
  if (!build) throw new Error('Missing build');
  const create = (version: string, root = sample) =>
    admin.call('POST', root + '/configs', {
      ...setup,
      reason,
      name: 'Unsupported',
      settings: { profiles: { mode: 'named', profileVersionId: version } },
    });
  const profile = saved.parse(
    await make(sample + '/profiles', {
      harnessName: 'hermes',
      name: 'Hermes only',
      instructions: 'Ask first',
      reason,
    }),
  );
  expect(await create(profile.versionId)).toMatchObject({
    status: 400,
    body: { message: matching(/hermes.*No profile/i) },
  });
  const limited = saved.parse(
    await make(sample + '/profiles', {
      harnessName: build.name,
      name: 'Seeded',
      starter: 'Coding',
      reason,
    }),
  );
  expect(await create(limited.versionId)).toMatchObject({
    status: 400,
    body: { message: matching(/seed memory.*No profile/i) },
  });
  await withMemory(async () => {
    expect(await create(limited.versionId)).toMatchObject({
      status: 400,
      body: { message: matching(/10 characters.*No profile/i) },
    });
  });
  const other = await otherLegacyProject();
  expect(await create(profile.versionId, other)).toMatchObject({
    status: 400,
    body: { message: matching(/project/i) },
  });
  expect(
    (
      await admin.call('POST', path, {
        ...setup,
        reason,
        name: 'Mapped',
        settings: { profiles: { mode: 'each_agents_own', versions: [] } },
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await admin.call('POST', sample + '/profiles', {
        name: 'Unknown',
        harnessName: 'missing',
        instructions: 'Ask',
        reason,
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await admin.call('POST', sample + '/profiles/' + profile.id + '/versions', {
        harnessName: build.name,
        instructions: 'Change',
        reason,
      })
    ).status,
  ).toBe(400);
  const incompatibleBuilds: unknown = expect.objectContaining({
    [build.id]: matching(/seed memory/i),
  });
  expect(await read(sample + '/config-coverage')).toMatchObject({
    profiles: including([
      expect.objectContaining({
        id: limited.versionId,
        harnessName: build.name,
        incompatibleBuilds,
      }),
    ]),
  });
});

test('a config defaults to No profile independently of the project starters', async () => {
  const path = sample + '/configs';
  const input = { ...(await parts()), name: 'Defaults', reason };
  const created = await make(path, input);
  const { configId } = config.parse(created);
  expect(created).toMatchObject({
    number: 1,
    note: reason,
    settings: {
      temperature: null,
      thinkingEffort: null,
      maxOutputTokens: null,
      stepBudget: 30,
      tokenBudget: 200000,
      skills: 'own_and_profile',
      memoryMode: 'off',
      tools: null,
      profiles: { mode: 'none' },
    },
  });
  expect(await read(path + '/' + configId)).toEqual(created);
  const settings = {
    temperature: 0.6,
    thinkingEffort: 'none',
    maxOutputTokens: 2000,
    stepBudget: 11,
    tokenBudget: 5000,
    memoryMode: 'off',
    skills: 'own_and_profile',
    tools: null,
    profiles: { mode: 'none' },
  };
  expect(await make(path, { ...input, name: 'Custom', settings })).toMatchObject({ settings });
});
test('a profile says who saved each version and how many configs have it', async () => {
  const profiles = sample + '/profiles';
  const content = { instructions: 'Ask for a receipt', reason };
  const first = saved.parse(
    await make(profiles, { name: 'Counted', harnessName: 'hermes', ...content }),
  );
  const versions = profiles + '/' + first.id + '/versions';
  await call('POST', versions, { ...content, instructions: 'Ask twice' }, engineer);
  const { account } = z
    .object({ account: named })
    .parse((await engineer.call('GET', '/api/session')).body);
  const configs = sample + '/configs';
  const settings = {
    temperature: null,
    thinkingEffort: null,
    maxOutputTokens: null,
    stepBudget: 11,
    tokenBudget: 5000,
    memoryMode: 'off',
    skills: 'own_and_profile',
    tools: null,
    profiles: { mode: 'named', profileVersionId: first.versionId },
  };
  const input = { ...(await hermesParts()), settings, reason };
  const one = config.parse(await make(configs, { ...input, name: 'Counted once' }));
  await make(configs, { ...input, name: 'Counted too' });
  // Another version of the same config is no other config.
  await make(configs + '/' + one.configId + '/versions', {
    ...input,
    configVersionId: one.versionId,
    settings: { ...settings, stepBudget: 12 },
  });
  expect(await read(profiles + '/' + first.id)).toMatchObject({
    versions: [
      { number: 2, author: account.name, configCount: 0 },
      { number: 1, configCount: 2 },
    ],
  });
  await make(sample + '/items/config/' + one.configId + '/archive', {});
  expect(await read(profiles + '/' + first.id)).toMatchObject({
    versions: [{ configCount: 0 }, { configCount: 1 }],
  });
  const archived: unknown = expect.arrayContaining([
    expect.objectContaining({ kind: 'config', id: one.configId, name: 'Counted once' }),
  ]);
  expect(await admin.call('DELETE', sample + '/items/profile/' + first.id)).toMatchObject({
    status: 409,
    body: { dependents: archived },
  });
});
test('a config change needs a reason and records its author and starting version', async () => {
  const path = sample + '/configs';
  const input = { ...(await parts()), name: 'Set limits', reason };
  const first = config.parse(await make(path, input));
  const address = path + '/' + first.configId;
  const change = {
    ...(await parts()),
    configVersionId: first.versionId,
    settings: { ...first.settings, stepBudget: 15 },
  };
  expect((await admin.call('POST', address + '/versions', change)).status).toBe(400);
  expect((await admin.call('POST', address + '/versions', { ...change, reason: ' ' })).status).toBe(
    400,
  );
  const { account } = z
    .object({ account: named })
    .parse(await call('GET', '/api/session', undefined, engineer));
  const next = await call('POST', address + '/versions', { ...change, reason: 'Faster' }, engineer);
  expect(next).toMatchObject({
    number: 2,
    startedFromId: first.versionId,
    note: 'Faster',
    savedById: account.id,
    settings: { stepBudget: 15 },
  });
  expect(await read(address)).toEqual(next);
  expect(await call('GET', sample + '/config-coverage', undefined, engineer)).toMatchObject({
    awaitingDiagnosis: 0,
    profiles: including([expect.objectContaining({ name: 'Coding', seeded: true })]),
    versions: including([
      expect.objectContaining({
        configId: first.configId,
        number: 2,
        author: account.name,
        differences: [{ part: 'stepBudget', name: 'Step budget', from: 30, to: 15, forced: null }],
        tested: false,
        verdict: null,
      }),
    ]),
  });
  expect(await read(sample + '/config-versions/' + first.versionId)).toMatchObject({
    number: 1,
    startedFromId: null,
    settings: { stepBudget: 30 },
  });
  const outside = projects + '/' + named.parse(await make(projects, { name: 'New org' })).id;
  expect((await admin.call('GET', outside + '/configs/' + first.configId)).status).toBe(404);
  expect(
    (
      await admin.call('POST', outside + '/configs/' + first.configId + '/versions', {
        ...change,
        reason,
      })
    ).status,
  ).toBe(404);
});
test('the difference check counts a profile version once and warns about several changes', async () => {
  const profiles = sample + '/profiles';
  const original = saved.parse(
    await make(profiles, {
      name: 'Support',
      harnessName: 'hermes',
      instructions: 'Assist',
      reason,
    }),
  );
  const latest = saved.parse(
    await make(profiles + '/' + original.id + '/versions', { instructions: 'Advise', reason }),
  );
  const profile = (profileVersionId: string) => ({ mode: 'named', profileVersionId });
  const create = async (name: string, versionId: string, stepBudget = 30) =>
    config.parse(
      await make(sample + '/configs', {
        name,
        ...(await hermesParts()),
        reason,
        settings: { profiles: profile(versionId), stepBudget },
      }),
    );
  const from = await create('Before', original.versionId);
  const after = await create('After', latest.versionId);
  const several = await create('Two changes', latest.versionId, 15);
  const path = sample + '/config-differences?from=' + from.versionId + '&to=';
  expect(await read(path + from.versionId)).toMatchObject({ finding: 'matches', differences: [] });
  const changed = {
    part: 'profiles',
    name: 'Agent profile',
    from: profile(original.versionId),
    to: profile(latest.versionId),
    forced: null,
  };
  expect(await read(path + after.versionId)).toMatchObject({
    finding: 'one difference',
    differences: [changed],
  });
  expect(await read(path + several.versionId)).toMatchObject({
    finding: 'several differences',
    warning: matching(/cannot be isolated/),
    differences: [
      { part: 'stepBudget', name: 'Step budget', from: 30, to: 15, forced: null },
      changed,
    ],
  });
});
test('trials keep the profile version locked by their config after the profile changes', async () => {
  const original = saved
    .array()
    .parse(await read(sample + '/profiles'))
    .find((p) => p.name === 'File analysis');
  if (!original) throw new Error('Missing File analysis');
  const setup = await hermesParts();
  const { versionId: configVersionId } = config.parse(
    await make(sample + '/configs', {
      ...setup,
      name: 'Pin',
      settings: {
        memoryMode: 'off',
        profiles: { mode: 'named', profileVersionId: original.versionId },
      },
      reason,
    }),
  );
  const [task] = z
    .object({ versionId: z.string() })
    .array()
    .parse(await read(sample + '/tasks'));
  if (!task) throw new Error('Missing task');
  await make(sample + '/profiles/' + original.id + '/versions', {
    instructions: 'Revised',
    reason,
  });
  const taskVersionId = task.versionId;
  const { id } = z
    .object({ id: z.string() })
    .parse(await make(sample + '/trials', { configVersionId, taskVersionId }));
  expect(await read(sample + '/trials/' + id)).toMatchObject({
    config: { versionId: configVersionId },
    profileVersionId: original.versionId,
  });
  const namedProfile = saved.parse(
    await make(sample + '/profiles', {
      name: 'Manager',
      harnessName: 'hermes',
      instructions: 'Review',
      reason,
    }),
  );
  const other = config.parse(
    await make(sample + '/configs', {
      ...setup,
      name: 'One profile',
      settings: {
        memoryMode: 'off',
        profiles: { mode: 'named', profileVersionId: namedProfile.versionId },
      },
      reason,
    }),
  );
  const draft = z
    .object({ id: z.string() })
    .parse(await make(sample + '/experiments', { name: 'Test' }));
  const address = sample + '/experiments/' + draft.id;
  const plan = {
    baselineId: configVersionId,
    compared: [{ configVersionId: other.versionId, label: 'Manager' }],
    hypothesis: 'Better',
    taskSetVersionId: z
      .object({ taskSetVersion: z.object({ id: z.string() }) })
      .parse(await read(address)).taskSetVersion.id,
    tasks: [{ taskVersionId, main: true }],
    trialsPerTask: { main: 1, other: 1 },
    execution: { spendingCap: { unit: 'tokens', amount: 1_000_000 } },
  };
  expect(await call('PUT', address, { name: 'Test', plan })).toMatchObject({
    review: { comparisons: [{ finding: 'one difference', differences: ['profiles'] }] },
  });
  const plain = config.parse(
    await make(sample + '/configs', {
      ...setup,
      name: 'No profile',
      settings: { memoryMode: 'off', profiles: { mode: 'none' } },
      reason,
    }),
  );
  await call('PUT', address, {
    name: 'Test',
    plan: {
      ...plan,
      compared: [
        { configVersionId: other.versionId, label: 'Manager v1' },
        { configVersionId: plain.versionId, label: 'No profile' },
      ],
    },
  });
  expect(await read(address)).toMatchObject({
    review: {
      trialCount: 3,
      comparisons: [{ differences: ['profiles'] }, { differences: ['profiles'] }],
    },
    plan: {
      tasks: plan.tasks,
      taskSetVersionId: plan.taskSetVersionId,
      compared: [{ label: containing('Manager v1') }, { label: containing('No profile') }],
    },
  });
  await make(address + '/start', {});
  const trials = await read(address + '/trials');
  expect(trials).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ configVersionId: plain.versionId, profileVersionId: null }),
      expect.objectContaining({ configVersionId, profileVersionId: original.versionId }),
      expect.objectContaining({
        configVersionId: other.versionId,
        profileVersionId: namedProfile.versionId,
      }),
    ]),
  );
});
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
  const { harnessBuildId } = await hermesParts();
  const staff = await harness('Staff', harnessBuildId, 'Check the receipt.');
  const manager = await harness('Manager', harnessBuildId, 'Review the claim.');
  const plain = await harness('Plain', harnessBuildId, '');
  const noMemory = await harness('No memory', (await parts()).harnessBuildId, '');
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
/** A capability entry for the installed build, only for testing its settings. No trial runs. */
async function withMemory(check: (visitor: Visitor) => Promise<void>) {
  const { harnessBuildId } = await parts();
  const build = named
    .extend({ version: z.string() })
    .array()
    .parse(await read('/api/harness-builds'))
    .find((b) => b.id === harnessBuildId);
  if (!build) throw new Error('No build');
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
    await check(admin);
  } finally {
    await save(original, latest.number + 2);
  }
}

test('a config and a new version both refuse memory on a build without it', async () => {
  const path = sample + '/configs';
  const input = { ...(await parts()), name: 'Memory check', reason };
  const first = config.parse(await make(path, input));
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
      harnessBuildId: first.harnessBuildId,
      modelEntryId: first.modelEntryId,
      configVersionId: first.versionId,
      settings: { ...first.settings, memoryMode: 'shared' },
      reason,
    }),
  ).toMatchObject(refusal);
});

test('a harness with memory starts from seed when available and shares only when explicitly asked', async () => {
  await withMemory(async (visitor) => {
    const base = { ...(await parts()), reason };
    const create = (name: string, settings: object) =>
      call('POST', sample + '/configs', { ...base, name, settings }, visitor);
    const plain = saved.parse(
      await make(sample + '/profiles', {
        name: 'Plain',
        harnessName: 'opencode',
        instructions: 'Hello',
        reason,
      }),
    );
    expect(
      await create('Plain', { profiles: { mode: 'named', profileVersionId: plain.versionId } }),
    ).toMatchObject({ settings: { memoryMode: 'on' } });
    const seed = saved.parse(
      await make(sample + '/seed-memories', { name: 'Short', text: 'Blue', reason }),
    );
    const seeded = saved.parse(
      await make(sample + '/profiles', {
        name: 'Short',
        harnessName: 'opencode',
        instructions: '',
        seedMemoryVersionId: seed.versionId,
        reason,
      }),
    );
    expect(
      await create('Seeded', { profiles: { mode: 'named', profileVersionId: seeded.versionId } }),
    ).toMatchObject({ settings: { memoryMode: 'on_from_seed' } });
    expect(await create('Explicit', { memoryMode: 'off' })).toMatchObject({
      settings: { memoryMode: 'off' },
    });
    expect(await create('Shared', { memoryMode: 'shared' })).toMatchObject({
      settings: { memoryMode: 'shared' },
      warning: matching(/no verdict/i),
    });
  });
});
test('profile support lists missing parts and flags seed memory over the build limit', async () => {
  const build = await parts();
  const seed = await make(sample + '/seed-memories', {
    name: 'Too long',
    text: '12345678901',
    reason,
  });
  const version = saved.parse(seed);
  const path = sample + '/profiles';
  const profile = saved.parse(
    await make(path, {
      name: 'Size',
      harnessName: 'opencode',
      instructions: 'Act',
      seedMemoryVersionId: version.versionId,
      reason,
    }),
  );
  const address = path + '/' + profile.id;
  expect(await read(address)).toMatchObject({
    harnessSupport: including([
      expect.objectContaining({
        harnessBuildId: build.harnessBuildId,
        seedMemory: false,
        skills: true,
        instructions: true,
      }),
    ]),
  });
  await withMemory(async (visitor) => {
    for (const url of [address, sample + '/seed-memories/' + version.id]) {
      expect(await call('GET', url, undefined, visitor)).toMatchObject({
        harnessSupport: including([
          expect.objectContaining({
            harnessBuildId: build.harnessBuildId,
            seedMemory: true,
            maxCharacters: 10,
            overLimit: true,
          }),
        ]),
      });
    }
  });
});
test('a build that forces memory off contributes a second difference with its reason', async () => {
  const [house] = config.array().parse(await read(sample + '/config-versions'));
  if (!house) throw new Error('Missing House config');
  const create = async (harnessBuildId: string) =>
    config.parse(
      await make(sample + '/configs', {
        name: 'Build ' + harnessBuildId,
        ...(await parts()),
        harnessBuildId,
        reason,
      }),
    );
  const from = await create(house.harnessBuildId);
  const to = await create((await parts()).harnessBuildId);
  expect(
    await read(sample + '/config-differences?from=' + from.versionId + '&to=' + to.versionId),
  ).toMatchObject({
    finding: 'several differences',
    differences: [
      { part: 'harness', forced: null },
      { part: 'memoryMode', from: 'on', to: 'off', forced: matching(/memory/i) },
    ],
  });
});
test('copies cannot introduce old combined configs or profiles into a new project', async () => {
  const { id: projectId } = named.parse(await make(projects, { name: 'Independent only' }));
  const [house] = config.array().parse(await read(sample + '/config-versions'));
  const [profile] = saved.array().parse(await read(sample + '/profiles'));
  if (!house || !profile) throw new Error('Missing legacy records');
  for (const path of ['/configs/' + house.configId, '/profiles/' + profile.id]) {
    expect((await admin.call('POST', sample + path + '/copy', { projectId })).status).toBe(404);
  }
  const root = projects + '/' + projectId;
  expect(await read(root + '/configs')).toEqual([]);
  expect(await read(root + '/profiles')).toEqual([]);
  expect(await read(root + '/skills')).toHaveLength(4);
  expect(await read(root + '/seed-memories')).toHaveLength(4);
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
      harnessBuildId: (await hermesParts()).harnessBuildId,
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
      harnessBuildId: (await hermesParts()).harnessBuildId,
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
