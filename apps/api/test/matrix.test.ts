import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { z } from 'zod';
import { configVersionListSchema } from '../src/configs/config.schema.js';
import { limitsInForceSchema } from '../src/experiment-limits/experiment-limits.schema.js';
import {
  experimentTrialsSchema,
  repeatPreviewSchema,
} from '../src/experiments/experiment.schema.js';
import { matrixAnswerSchema } from '../src/experiments/matrix.schema.js';
import { modelSchema } from '../src/models/models.schema.js';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { admin, call, engineer, make, named, read, sample } from './project-fixture.js';

async function draft() {
  const address = sample + '/experiments';
  const { id } = z.object({ id: z.guid() }).parse(await make(address, { name: 'Vary a setting' }));
  return address + '/' + id;
}

test('a preview explains every unavailable combination without changing the draft', async () => {
  const address = await draft();
  const before = await read(address);
  const request = {
    modelConfigVersionIds: [randomUUID()],
    harnessConfigVersionIds: [randomUUID()],
    settings: { stepBudget: [1, 0] },
  };
  const preview = matrixAnswerSchema.parse(await make(address + '/matrix/preview', request));
  expect(preview).toMatchObject({
    matrix: {
      request,
      baseline: null,
      cells: [{ configVersionId: null }, { configVersionId: null }],
    },
    trials: 0,
    runs: 0,
    plannedComparisons: 0,
  });
  expect(preview.matrix.cells[0]?.reason).toMatch(/model config version/i);
  expect(preview.matrix.cells[1]?.reason).toMatch(/step budget/i);
  expect((await admin.call('POST', address + '/matrix', request)).status).toBe(400);
  expect(await read(address)).toEqual(before);
});

async function choices(harnessName = 'hermes') {
  const [entry] = modelSchema.array().parse(await read('/api/model-entries'));
  const build = named
    .array()
    .parse(await read('/api/harness-builds'))
    .find((b) => b.name === harnessName);
  if (!entry || !build) throw new Error('Missing sample model or harness');
  const saved = z.object({ versionId: z.guid() });
  const reason = 'Compare settings';
  const model = saved.parse(
    await make(sample + '/model-configs', {
      name: 'Brief ' + randomUUID(),
      modelEntryVersionId: entry.currentVersion.id,
      reason,
    }),
  );
  const harness = saved.parse(
    await make(sample + '/harness-configs', {
      name: 'Shop ' + randomUUID(),
      harnessBuildId: build.id,
      reason,
    }),
  );
  return {
    modelEntryId: entry.id,
    request: {
      modelConfigVersionIds: [model.versionId],
      harnessConfigVersionIds: [harness.versionId],
    },
  };
}

test('the review distinguishes runs where only the instructions changed', async () => {
  const address = await draft();
  const { request } = await choices();
  await make(address + '/matrix', {
    ...request,
    settings: { instructions: ['Check stock', 'Ask a manager'] },
  });
  const { review } = await readExperiment(admin, address);
  expect(review.comparisons).toMatchObject([
    { finding: 'one difference', differences: ['instructions'] },
  ]);
});

test('a selected baseline and all step comparisons share three runs with two trials each', async () => {
  const address = await makeDraft(admin, sample.split('/').at(-1) ?? '', {
    main: ['Order total'],
    compared: [],
    trialsPerTask: { main: 2, other: 1 },
  });
  const { request, modelEntryId } = await choices();
  const { plan, name } = await readExperiment(admin, address);
  const prices = { [modelEntryId]: { inputUsdPerMillion: 1, outputUsdPerMillion: 5 } };
  expect((await admin.call('PUT', address, { name, plan: { ...plan, prices } })).status).toBe(200);
  const options = { ...request, settings: { stepBudget: [10, 20, 30, 40, 30, 0] } };
  const path = address + '/matrix';
  const preview = matrixAnswerSchema.parse(await make(path + '/preview', options));
  expect(preview).toMatchObject({ trials: 8, runs: 4, plannedComparisons: 3 });
  const [a, b, c, d, alias, invalid] = preview.matrix.cells;
  if (!a || !b || !c || !d || !alias || !invalid) throw new Error('Missing comparison choices');
  const picked = {
    ...options,
    selected: [a.key, b.key, c.key, alias.key],
    baseline: b.key,
    compareBy: ['stepBudget'],
  };
  const check = matrixAnswerSchema.parse(await make(path + '/preview', picked));
  expect(check).toMatchObject({ trials: 6, runs: 3, plannedComparisons: 3 });
  expect(check.estimate.costUsd).toBeCloseTo(0.6);
  const applied = matrixAnswerSchema.parse(await make(path, picked));
  const [first, baseline, third, leftOut, shared, impossible] = applied.matrix.cells;
  expect(shared).toMatchObject({ equivalentTo: c.key, configVersionId: third?.configVersionId });
  expect(leftOut).toMatchObject({ selected: false, reason: null, configVersionId: null });
  expect(impossible).toMatchObject({ selected: false, configVersionId: null });
  expect(impossible?.reason).toMatch(/step budget/i);
  const draft = await readExperiment(admin, address);
  expect(draft.plan.matrix).toEqual(applied.matrix);
  expect(draft.plan.baselineId).toBe(baseline?.configVersionId);
  expect(draft.plan.comparisons).toEqual([
    { referenceId: first?.configVersionId, configVersionId: third?.configVersionId },
  ]);
  expect(draft.review).toMatchObject({ ready: true, configCount: 3, trialCount: 6 });
  expect(draft.estimate).toEqual(applied.estimate);
  const start = await make(address + '/start', {});
  expect(start).toMatchObject({
    state: 'running',
    lock: { plannedComparisons: 3, trials: { waiting: 6 } },
    estimate: applied.estimate,
  });
  const trials = experimentTrialsSchema.parse(await read(address + '/trials'));
  expect(trials).toHaveLength(6);
  for (const cell of [first, baseline, third]) {
    const run = trials.filter((t) => t.configVersionId === cell?.configVersionId);
    expect(run.map((t) => t.taskVersionId)).toEqual([
      plan.tasks[0]?.taskVersionId,
      plan.tasks[0]?.taskVersionId,
    ]);
    expect(run.map((t) => t.index).sort()).toEqual([1, 2]);
  }
});

test('100 variations stay private to the draft and never enter the config or resource libraries', async () => {
  const address = await draft();
  const { request } = await choices();
  const libraries = () =>
    Promise.all(
      [
        'model-configs',
        'harness-configs',
        'model-config-versions',
        'harness-config-versions',
        'skills',
        'seed-memories',
        'profiles',
        'configs',
        'config-versions',
      ].map((kind) => read(sample + '/' + kind)),
    );
  const before = await libraries();
  const steps = Array.from({ length: 100 }, (_, index) => index + 1);
  const options = { ...request, settings: { stepBudget: [...steps, 0] } };
  const answer = matrixAnswerSchema.parse(await make(address + '/matrix', options));
  expect(answer).toMatchObject({ runs: 100, plannedComparisons: 99 });
  expect(answer.matrix.cells.at(-1)).toMatchObject({ selected: false, configVersionId: null });
  const versions = configVersionListSchema.parse(await read(address + '/config-versions'));
  expect(versions).toHaveLength(100);
  expect(versions.map((v) => v.settings.stepBudget).sort((a, b) => a - b)).toEqual(steps);
  const { name, plan } = await readExperiment(admin, address);
  delete plan.matrix;
  const saved = await admin.call('PUT', address, { name, plan });
  expect(saved.status).toBe(200);
  expect((await readExperiment(admin, address)).plan.matrix).toEqual(answer.matrix);
  expect(await libraries()).toEqual(before);
}, 60000);

test('a private version cannot be edited, forged, shared as a setup or supplied to another plan', async () => {
  const address = await draft();
  const { request } = await choices();
  await make(address + '/matrix', { ...request, settings: { stepBudget: [4, 7] } });
  const { id, name, plan } = await readExperiment(admin, address);
  const first = plan.matrix?.cells[0];
  const settings = first?.resolved;
  if (!first || !settings || !plan.baselineId) throw new Error('Missing baseline');
  const other = await draft();
  const configChanges = [
    {
      configVersionId: plan.baselineId,
      settings: settings.settings,
      harnessBuildId: settings.harnessBuildId,
      modelEntryId: settings.modelEntryId,
      reason: 'Overwrite',
    },
  ];
  expect((await admin.call('PUT', other, { name, plan })).status).toBe(400);
  expect(
    (await admin.call('PUT', other, { name, plan: { ...plan, matrix: undefined }, configChanges }))
      .status,
  ).toBe(400);
  expect((await admin.call('PUT', address, { name, plan, configChanges })).status).toBe(400);
  expect(
    (
      await admin.call('POST', other + '/grid', {
        baselineId: plan.baselineId,
        modelEntryIds: [settings.modelEntryId],
        harnessBuildIds: [settings.harnessBuildId],
        settings: {},
      })
    ).status,
  ).toBe(404);
  expect(
    (await admin.call('POST', sample + '/saved-setups', { name, experimentId: id })).status,
  ).toBe(409);
  first.selection.overrides.stepBudget = 999;
  expect((await admin.call('PUT', address, { name, plan })).status).toBe(400);
  expect(
    (await admin.call('PUT', address, { name, plan: { ...plan, matrix: undefined, compared: [] } }))
      .status,
  ).toBe(400);
  expect(
    (await readExperiment(admin, address)).plan.matrix?.cells[0]?.selection.overrides.stepBudget,
  ).toBe(4);
  expect(JSON.stringify(await read(other))).not.toContain(plan.baselineId);
  expect(await read(other + '/config-versions')).toEqual([]);
});

test('view and run permissions suffice only on the runner’s own draft and never grant library edits', async () => {
  const runner = z
    .object({ id: z.guid(), email: z.string() })
    .array()
    .parse(await read('/api/accounts'))
    .find((r) => r.email === 'engineer@test.example');
  if (!runner) throw new Error('Missing runner');
  const role = z.object({ id: z.guid() }).parse(
    await make('/api/roles', {
      name: 'Experiment runner',
      grants: {
        'experiment.run': 'yes',
        'experiment.view': 'yes',
        'config.view': 'yes',
        'task.view': 'yes',
      },
    }),
  );
  const membership = sample + '/people/' + runner.id;
  const { request } = await choices();
  const options = { ...request, settings: { stepBudget: [6, 8] } };
  const others = await draft();
  await call('PUT', membership, { roles: [role.id] });
  try {
    const run = (method: string, path: string, body?: unknown) => engineer.call(method, path, body);
    for (const suffix of ['/matrix', '/matrix/preview'])
      expect((await run('POST', others + suffix, options)).status).toBe(403);
    expect((await run('POST', others + '/start')).status).toBe(403);
    const own = await makeDraft(engineer, sample.split('/').at(-1) ?? '', {
      main: ['Order total'],
      compared: [],
    });
    const before = await readExperiment(engineer, own);
    expect((await run('PUT', others, { name: 'Change', plan: before.plan })).status).toBe(403);
    expect(
      (
        await run('PUT', own, {
          name: 'Change',
          plan: before.plan,
          configChanges: [
            {
              configVersionId: before.plan.baselineId,
              reason: 'Edit',
              harnessBuildId: randomUUID(),
              modelEntryId: randomUUID(),
              settings: {
                temperature: null,
                thinkingEffort: null,
                maxOutputTokens: null,
                tokenBudget: 4000,
                stepBudget: 8,
                profiles: { mode: 'none' },
              },
            },
          ],
        })
      ).status,
    ).toBe(403);
    expect((await run('POST', own + '/matrix/preview', options)).status).toBe(201);
    expect((await run('POST', own + '/matrix', options)).status).toBe(201);
    const { plan, name } = await readExperiment(engineer, own);
    expect((await run('PUT', own, { name, plan })).status).toBe(200);
    await call('PUT', '/api/roles/' + role.id, {
      name: 'Experiment runner',
      grants: { 'experiment.run': 'yes', 'config.view': 'yes' },
    });
    for (const suffix of ['/matrix', '/matrix/preview', '/start'])
      expect((await run('POST', own + suffix, options)).status).toBe(403);
    expect((await run('PUT', own, { name, plan })).status).toBe(403);
    await call('PUT', '/api/roles/' + role.id, {
      name: 'Experiment runner',
      grants: {
        'experiment.run': 'yes',
        'experiment.view': 'yes',
        'config.view': 'yes',
        'task.view': 'yes',
      },
    });
    expect((await run('POST', own + '/start')).status).toBe(202);
    expect((await run('POST', own + '/matrix', options)).status).toBe(409);
  } finally {
    await call('PUT', membership, { roles: ['engineer'] });
  }
});

test('an editor can explicitly share the input choices of a matrix without sharing snapshots', async () => {
  const source = await draft();
  const { request } = await choices();
  const options = { ...request, settings: { stepBudget: [12, 13, 14] }, compareBy: ['stepBudget'] };
  await make(source + '/matrix', options);
  const { id, plan } = await readExperiment(admin, source);
  const setups = sample + '/saved-setups';
  const setup = await make(setups, { name: 'Step changes', experimentId: id, includeMatrix: true });
  expect(setup).toMatchObject({ plan: { baselineId: null, compared: [], matrixRequest: options } });
  if (!plan.baselineId) throw new Error('Missing baseline');
  expect(JSON.stringify(await read(setups))).not.toContain(plan.baselineId);
  const savedSetupId = z.object({ id: z.guid() }).parse(setup).id;
  const experiments = sample + '/experiments';
  const made = z
    .object({ id: z.guid() })
    .parse(await make(experiments, { name: 'Reused steps', savedSetupId }));
  const reused = await readExperiment(admin, experiments + '/' + made.id);
  expect(reused.plan.baselineId).not.toBe(plan.baselineId);
  expect(reused.plan.matrix?.request).toMatchObject(options);
  expect(reused.plan.matrix?.cells.map((c) => c.resolved?.settings.stepBudget)).toEqual([
    12, 13, 14,
  ]);
  expect(reused.review.configCount).toBe(3);
  expect(reused.review.comparisons).toHaveLength(3);
});

test('copies and repeats preserve the selected cells and extra pairs but have their own snapshots and trials', async () => {
  const address = await makeDraft(admin, sample.split('/').at(-1) ?? '', {
    main: ['Order total'],
    compared: [],
  });
  const { request } = await choices();
  const options = {
    ...request,
    settings: { stepBudget: [10, 20, 30, 10] },
    compareBy: ['stepBudget'],
  };
  await make(address + '/matrix', options);
  await make(address + '/start', {});
  const source = await readExperiment(admin, address);
  const { plan } = source;
  const ids = plan.matrix?.cells.map((c) => c.configVersionId);
  const firstTrials = experimentTrialsSchema
    .parse(await read(address + '/trials'))
    .map((t) => t.id);
  const preview = await read(address + '/repeat-preview');
  expect(preview).toMatchObject({ blockers: [], changes: [], plan });
  for (const route of ['copies', 'repeats']) {
    const { id } = z.object({ id: z.guid() }).parse(await make(address + '/' + route, {}));
    const next = sample + '/experiments/' + id;
    const copy = await readExperiment(admin, next);
    expect(copy.plan.matrix?.request).toEqual(plan.matrix?.request);
    expect(copy.plan.matrix?.cells.map((c) => c.resolved)).toEqual(
      plan.matrix?.cells.map((c) => c.resolved),
    );
    expect(copy.plan.tasks).toEqual(plan.tasks);
    for (const cell of copy.plan.matrix?.cells ?? [])
      expect(ids).not.toContain(cell.configVersionId);
    const [a, b, c, alias] = copy.plan.matrix?.cells ?? [];
    expect(copy.plan.baselineId).toBe(a?.configVersionId);
    expect(alias?.configVersionId).toBe(a?.configVersionId);
    expect(copy.plan.comparisons).toEqual([
      { referenceId: b?.configVersionId, configVersionId: c?.configVersionId },
    ]);
    if (route === 'copies') {
      expect(copy.state).toBe('draft');
      expect(copy.plan.hypothesis).toBe('');
    } else {
      expect(copy.state).toBe('running');
      const trials = experimentTrialsSchema.parse(await read(next + '/trials'));
      expect(trials).toHaveLength(3);
      expect(trials.map((t) => t.configVersionId).sort()).toEqual(
        [a?.configVersionId, b?.configVersionId, c?.configVersionId].sort(),
      );
      for (const trial of trials) expect(firstTrials).not.toContain(trial.id);
    }
  }
});

test('skill choices with skills off share one run, active sets each keep their own pins and comparisons', async () => {
  const version = z.object({ versionId: z.guid() });
  const reason = 'Try skill combinations';
  const skill = async (name: string) =>
    version.parse(
      await make(sample + '/skills', {
        reason,
        files: [
          {
            path: 'SKILL.md',
            content: '---\nname: ' + name + '\ndescription: Step\n---\nDo the step.',
          },
        ],
      }),
    ).versionId;
  const [a, b] = [await skill('returns'), await skill('checkout')];
  const seed = version.parse(
    await make(sample + '/seed-memories', {
      name: 'Initial rules',
      reason,
      text: 'Small returns only',
    }),
  );
  const address = await draft();
  const { request } = await choices();
  const options = {
    ...request,
    settings: {
      skills: ['off', 'profile_only'],
      skillVersionIds: [[], [a], [b], [a, b]],
      seedMemoryVersionId: [seed.versionId],
      memoryMode: ['on_from_seed'],
      tools: [null, ['web_search']],
      instructions: ['Check the receipt.'],
      maxOutputTokens: [500],
      tokenBudget: [40000],
    },
  };
  const path = address + '/matrix';
  const preview = matrixAnswerSchema.parse(await make(path + '/preview', options));
  expect(preview.runs).toBe(5);
  expect(
    preview.matrix.cells.filter((c) => c.reason?.toLowerCase().includes('tools')),
  ).toHaveLength(8);
  const [disabled, alias, , , none, first, second, both] = preview.matrix.cells.filter(
    (c) => c.selected,
  );
  if (!disabled || !alias || !none || !first || !second || !both)
    throw new Error('Missing skill choices');
  const made = matrixAnswerSchema.parse(
    await make(path, {
      ...options,
      baseline: none.key,
      pairs: [
        { reference: alias.key, compared: both.key },
        { reference: both.key, compared: disabled.key },
        { reference: disabled.key, compared: alias.key },
        { reference: first.key, compared: second.key },
      ],
    }),
  );
  expect(made).toMatchObject({ runs: 5, plannedComparisons: 6 });
  const { review } = await readExperiment(admin, address);
  const offered = review.presets.flatMap(({ configs }) =>
    configs ? [configs.baselineId, ...configs.compared.map((c) => c.configVersionId)] : [],
  );
  for (const cell of made.matrix.cells.filter((c) => c.selected))
    expect(offered).not.toContain(cell.configVersionId);
  const cells = made.matrix.cells.filter((c) => c.selected);
  expect(cells.filter((c) => c.equivalentTo === disabled.key)).toHaveLength(3);
  expect(cells[1]?.selection.overrides.skillVersionIds).toEqual([a]);
  expect(cells[1]?.resolved?.harnessSettings.skillVersionIds).toEqual([]);
  expect(cells.slice(4).map((c) => c.resolved?.harnessSettings.skillVersionIds)).toEqual([
    [],
    [a],
    [b],
    [a, b],
  ]);
  const versions = configVersionListSchema.parse(await read(address + '/config-versions'));
  expect(versions.find((v) => v.versionId === cells.at(-1)?.configVersionId)).toMatchObject({
    settings: { maxOutputTokens: 500 },
    harnessSettings: {
      skillVersionIds: [a, b],
      instructions: 'Check the receipt.',
      seedMemoryVersionId: seed.versionId,
      memoryMode: 'on_from_seed',
      tokenBudget: 40000,
    },
  });
});

test('a comparison dimension cannot expand into an unbounded list of pairs', async () => {
  const address = await draft();
  const { request } = await choices();
  const response = await admin.call('POST', address + '/matrix/preview', {
    ...request,
    settings: { stepBudget: Array.from({ length: 142 }, (_, i) => i + 1) },
    compareBy: ['stepBudget'],
  });
  expect(response.status).toBe(400);
  expect(JSON.stringify(response.body)).toMatch(/comparisons/i);
});

test('private selections require scored evidence before they can enter the library', async () => {
  const address = await makeDraft(admin, sample.split('/').at(-1) ?? '', {
    main: ['Order total'],
    compared: [],
  });
  const { request } = await choices();
  const answer = matrixAnswerSchema.parse(
    await make(address + '/matrix', {
      ...request,
      settings: { stepBudget: [6, 9] },
    }),
  );
  const configVersionId = answer.matrix.cells[0]?.configVersionId;
  const save = { configVersionId, modelName: 'Unevaluated', reason: 'Too soon' };
  const path = address + '/results/save-configs';
  expect((await admin.call('POST', path, save)).status).toBe(409);
  await make(address + '/start', {});
  // These trials have been queued, but no orchestrator has run them.
  expect((await admin.call('POST', path, save)).status).toBe(409);
  expect((await admin.call('POST', path, { ...save, settings: { temperature: 1 } })).status).toBe(
    400,
  );
  expect((await admin.call('POST', path, { configVersionId, reason: save.reason })).status).toBe(
    400,
  );
  expect(await read(sample + '/model-configs')).not.toContainEqual(
    expect.objectContaining({ name: save.modelName }),
  );
});

test.each([
  { name: 'pi', runs: 3, trials: 6, comparisons: 2 },
  { name: 'opencode', runs: 2, trials: 4, comparisons: 1 },
])(
  '$name tool order and build defaults share repetitions only where equivalent',
  async ({ name, runs, trials: count, comparisons }) => {
    const address = await makeDraft(admin, sample.split('/').at(-1) ?? '', {
      main: ['Order total'],
      compared: [],
      trialsPerTask: { main: 2, other: 1 },
    });
    const { request } = await choices(name);
    const tools = [['files', 'terminal'], ['terminal', 'files'], [], null];
    const answer = matrixAnswerSchema.parse(
      await make(address + '/matrix', {
        ...request,
        settings: { tools, skills: name === 'opencode' ? ['off', 'profile_only'] : ['off'] },
      }),
    );
    expect(answer).toMatchObject({ runs, trials: count, plannedComparisons: comparisons });
    expect(answer.matrix.cells.slice(0, 4).map((c) => c.selection.overrides.tools)).toEqual(tools);
    if (name === 'opencode') {
      const [a, b, empty, defaults, ...withoutSkills] = answer.matrix.cells;
      expect(a?.resolved?.harness.version).toBe('1.19.6');
      expect(defaults?.configVersionId).toEqual(a?.configVersionId);
      expect(empty?.configVersionId).not.toEqual(a?.configVersionId);
      expect(withoutSkills.map((c) => c.configVersionId)).toEqual(
        [a, b, empty, defaults].map((c) => c?.configVersionId),
      );
      expect(withoutSkills[0]?.selection.overrides.skills).toBe('profile_only');
    }
    const [first, alias] = answer.matrix.cells;
    expect(alias).toMatchObject({
      equivalentTo: first?.key,
      configVersionId: first?.configVersionId,
    });
    await make(address + '/start', {});
    const trials = experimentTrialsSchema.parse(await read(address + '/trials'));
    expect(trials.filter((t) => t.configVersionId === first?.configVersionId)).toHaveLength(2);
  },
);

test('an accepted token reduction keeps the selected pins and changes the repeat evidence only', async () => {
  const address = await makeDraft(admin, sample.split('/').at(-1) ?? '', {
    main: ['Order total'],
    compared: [],
  });
  const { request } = await choices();
  await make(address + '/matrix', { ...request, settings: { stepBudget: [4, 5, 4] } });
  await make(address + '/start', {});
  const { plan } = await readExperiment(admin, address);
  const path = '/api/experiment-limits';
  const { limits } = limitsInForceSchema.parse(await read(path));
  try {
    await make(path, { ...limits, tokensPerTrial: 100000 });
    const preview = repeatPreviewSchema.parse(await read(address + '/repeat-preview'));
    expect(preview).toMatchObject({ blockers: [], tokenLimit: 100000 });
    expect(preview.changes).toHaveLength(2);
    expect((await admin.call('POST', address + '/repeats', {})).status).toBe(409);
    const { id } = z
      .object({ id: z.guid() })
      .parse(await make(address + '/repeats', { acceptedChanges: preview.changes }));
    const target = sample + '/experiments/' + id;
    const repeat = await readExperiment(admin, target);
    const cells = repeat.plan.matrix?.cells;
    expect(cells?.map((c) => c.selection)).toEqual(plan.matrix?.cells.map((c) => c.selection));
    expect(cells?.map((c) => c.resolved)).toEqual(
      preview.plan.matrix?.cells.map((c) => c.resolved),
    );
    expect(cells?.map((c) => c.resolved?.harnessSettings.tokenBudget)).toEqual([
      100000, 100000, 100000,
    ]);
    expect(cells?.[0]?.resolved?.contentHash).not.toBe(
      plan.matrix?.cells[0]?.resolved?.contentHash,
    );
    const trials = experimentTrialsSchema.parse(await read(target + '/trials'));
    expect(trials).toHaveLength(2);
    for (const trial of trials)
      expect(await read(sample + '/trials/' + trial.id)).toMatchObject({
        terms: { tokenBudget: 100000 },
      });
    expect((await readExperiment(admin, address)).plan).toEqual(plan);
    expect(await read(target + '/repeat-preview')).toMatchObject({ blockers: [], changes: [] });
  } finally {
    await make(path, limits);
  }
});

test('a lower limit cannot silently double the repetitions of one effective config', async () => {
  const address = await makeDraft(admin, sample.split('/').at(-1) ?? '', {
    main: ['Order total'],
    compared: [],
  });
  const { request } = await choices();
  await make(address + '/matrix', { ...request, settings: { tokenBudget: [150000, 200000] } });
  await make(address + '/start', {});
  const path = '/api/experiment-limits';
  const { limits } = limitsInForceSchema.parse(await read(path));
  try {
    await make(path, { ...limits, tokensPerTrial: 100000 });
    const preview = repeatPreviewSchema.parse(await read(address + '/repeat-preview'));
    expect(preview.blockers.join(' ')).toMatch(/same settings/);
    expect(
      (await admin.call('POST', address + '/repeats', { acceptedChanges: preview.changes })).status,
    ).toBe(409);
  } finally {
    await make(path, limits);
  }
});

test('catalog pins quote independently, including an unpriced pin and a private price', async () => {
  const { modelEntryId, request } = await choices();
  const path = '/api/model-entries/' + modelEntryId;
  const original = modelSchema.parse(await read(path)).currentVersion;
  const set = async (content: typeof original.content) => {
    await make(path + '/versions', {
      baseVersionId: modelSchema.parse(await read(path)).currentVersion.id,
      content,
      reason: 'Test catalog pins',
    });
    return modelSchema.parse(await read(path)).currentVersion.id;
  };
  const model = async (rate: number) => {
    const version = await set({
      ...original.content,
      inputPricePerMillion: rate,
      outputPricePerMillion: 5,
      priceDate: '2026-12-01',
    });
    return z.object({ versionId: z.guid() }).parse(
      await make(sample + '/model-configs', {
        name: 'Price ' + String(rate),
        modelEntryVersionId: version,
        reason: 'Pin a price',
      }),
    ).versionId;
  };
  try {
    const first = await model(1);
    const second = await model(3);
    const address = await makeDraft(admin, sample.split('/').at(-1) ?? '', {
      main: ['Order total'],
      compared: [],
      execution: { spendingCap: { unit: 'usd', amount: 1 } },
    });
    const selection = {
      ...request,
      modelConfigVersionIds: [first, second, ...request.modelConfigVersionIds],
    };
    const preview = matrixAnswerSchema.parse(await make(address + '/matrix/preview', selection));
    expect(preview.estimate.configs.map((c) => c.costUsd)).toEqual([0.1, 0.2, null]);
    const applied = matrixAnswerSchema.parse(await make(address + '/matrix', selection));
    const { plan, name, review, estimate } = await readExperiment(admin, address);
    expect(estimate).toEqual(applied.estimate);
    expect(review.ready).toBe(false);
    expect((await admin.call('POST', address + '/start', {})).status).toBe(409);
    plan.prices[original.id] = { inputUsdPerMillion: 2, outputUsdPerMillion: 5 };
    await call('PUT', address, { name, plan });
    expect(await make(address + '/start', {})).toMatchObject({
      review: { ready: true },
      estimate: { configs: [{ costUsd: 0.1 }, { costUsd: 0.2 }, { costUsd: 0.15 }] },
    });
  } finally {
    await set(original.content);
  }
});

test('resume waits for the disabled model of a locked matrix without changing its pins', async () => {
  const address = await makeDraft(admin, sample.split('/').at(-1) ?? '', {
    main: ['Order total'],
    compared: [],
  });
  const { request, modelEntryId } = await choices();
  await make(address + '/matrix', { ...request, settings: { stepBudget: [10, 20] } });
  await make(address + '/start', {});
  const before = await read(address + '/config-versions');
  expect((await admin.call('POST', address + '/pause')).status).toBe(200);
  const model = '/api/model-entries/' + modelEntryId;
  await make(model + '/disable', {});
  const disabledReason: unknown = expect.stringMatching(/disabled.*new experiment/i);
  try {
    expect(await admin.call('POST', address + '/resume')).toMatchObject({
      status: 409,
      body: { message: disabledReason },
    });
    expect(await read(address)).toMatchObject({
      state: 'paused',
      lock: { trials: { waiting: 2 } },
    });
  } finally {
    await make(model + '/approve', {});
  }
  expect((await admin.call('POST', address + '/resume')).status).toBe(200);
  expect(await read(address + '/config-versions')).toEqual(before);
});

test('a valid matrix cell cannot carry foreign or missing pins into the saved plan', async () => {
  const address = await draft();
  const before = await read(address);
  const { request } = await choices();
  const other =
    '/api/projects/' + named.parse(await make('/api/projects', { name: 'Other pins' })).id;
  const version = z.object({ versionId: z.guid() });
  const [entry] = modelSchema.array().parse(await read('/api/model-entries'));
  const foreign = version.parse(
    await make(other + '/model-configs', {
      name: 'Elsewhere',
      reason: 'Other work',
      modelEntryVersionId: entry?.currentVersion.id,
    }),
  );
  for (const choice of [
    { modelConfigVersionIds: [...request.modelConfigVersionIds, foreign.versionId] },
    { harnessConfigVersionIds: [...request.harnessConfigVersionIds, randomUUID()] },
    { settings: { skillVersionIds: [[], [randomUUID()]] } },
    { settings: { seedMemoryVersionId: [null, randomUUID()] } },
  ]) {
    const mixed = { ...request, ...choice };
    const preview = matrixAnswerSchema.parse(await make(address + '/matrix/preview', mixed));
    expect(preview.runs).toBe(1);
    expect(preview.matrix.cells[1]?.reason).toMatch(/project/i);
    expect((await admin.call('POST', address + '/matrix', mixed)).status).toBe(400);
    expect(await read(address)).toEqual(before);
  }
});

test('a repeat flags a changed proxy target once while keeping both runs pinned', async () => {
  const { modelEntryId, request } = await choices();
  const path = '/api/model-entries/' + modelEntryId;
  const original = modelSchema.parse(await read(path)).currentVersion;
  const edit = async (baseVersionId: string, realModel: string) =>
    z.object({ id: z.guid() }).parse(
      await make(path + '/versions', {
        baseVersionId,
        reason: 'Update proxy target',
        content: { ...original.content, realModel },
      }),
    ).id;
  try {
    const pin = await edit(original.id, 'first-target');
    const model = z.object({ versionId: z.guid() }).parse(
      await make(sample + '/model-configs', {
        name: 'Pinned alias',
        modelEntryVersionId: pin,
        reason: 'Compare step settings',
      }),
    );
    const address = await makeDraft(admin, sample.split('/').at(-1) ?? '', {
      baseline: null,
      compared: [],
      main: ['Order total'],
    });
    await make(address + '/matrix', {
      ...request,
      modelConfigVersionIds: [model.versionId],
      settings: { stepBudget: [5, 10] },
    });
    await make(address + '/start', {});
    await edit(pin, 'next-target');
    const preview = repeatPreviewSchema.parse(await read(address + '/repeat-preview'));
    expect(preview.blockers).toEqual([]);
    expect(preview.checks.filter((c) => c.part === 'Model entry').map((c) => c.matched)).toEqual([
      false,
      false,
    ]);
    expect(preview).toMatchObject({
      warnings: [expect.stringMatching(/first-target.*next-target/)],
    });
    expect(preview.plan.matrix?.cells.map((c) => c.resolved?.modelEntryVersionId)).toEqual([
      pin,
      pin,
    ]);
  } finally {
    await make(path + '/restore', { versionId: original.id, reason: 'End comparison' });
  }
});

test('a proxy timeout override makes a separate run from the proxy default', async () => {
  const address = await draft();
  const { request } = await choices();
  await make(address + '/matrix', {
    ...request,
    settings: { timeoutSeconds: [null, 900] },
  });
  const { review } = await readExperiment(admin, address);
  expect(review.comparisons).toMatchObject([
    { finding: 'one difference', differences: ['timeoutSeconds'] },
  ]);
});
