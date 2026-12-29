import { expect, test } from 'vitest';
import { z } from 'zod';
import { madeExperimentSchema } from '../src/experiments/experiment.schema.js';
import {
  harnessConfigVersionSchema,
  modelConfigVersionSchema,
  type ConfigPair,
} from '../src/configs/config.schema.js';
import { reportAnswer } from '../src/reports/report.schema.js';
import { matrixAnswerSchema } from '../src/experiments/matrix.schema.js';
import { savedConfigsSchema, taskResultsSchema } from '../src/experiments/results.schema.js';
import { makeDraft } from './experiment-drafts.js';
import { channelPair } from './channel-pair.js';
import { readFirstHarness } from '../src/setup/harness-folder.js';
import { harnessesFolder } from './platform.js';
import {
  platform,
  listed,
  readResults,
  start,
  waitForResults,
  waitFor,
  recall,
} from './result-fixture.js';

const prompt =
  'The refund limit changed from 40 to 42. Which approval reference applies to a refund of 41? [canned-model: recall-reference]';

async function tryRefundConfig(root: string, previous: ConfigPair, selected: ConfigPair) {
  const { admin } = platform;
  const id = z.object({ id: z.guid() });
  const deployments = root + '/deployments';
  async function deploy(channel: 'chat' | 'api') {
    const created = await admin.call('POST', deployments, {
      name: 'Refunds ' + channel,
      channel,
      ...previous,
      enabled: true,
      confirmed: true,
    });
    expect(created.status).toBe(201);
    return id.parse(created.body).id;
  }
  const chatId = await deploy('chat');
  const apiId = await deploy('api');
  const api = deployments + '/' + apiId;
  const issued = await admin.call('POST', api + '/api-keys', { name: 'Orders', details: false });
  const app = id.extend({ key: z.string() }).parse(issued.body);
  const origin = 'http://' + (await platform.address('api', 3000));
  async function askApi() {
    const response = await fetch(origin + '/api/v1/deployments/' + apiId + '/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + app.key },
      body: JSON.stringify({ message: prompt, session: 'refund' }),
    });
    const body: unknown = await response.json();
    return { status: response.status, body };
  }

  async function askInChat(
    deploymentId: string | null,
    setup: ConfigPair,
    answer: string,
    replayOf?: string,
  ) {
    const input = deploymentId ? { deploymentId } : { ...setup, replayOf };
    const created = await admin.call('POST', root + '/chats', input);
    expect(created).toMatchObject({
      status: 201,
      body: { deploymentId, config: setup },
    });
    const chat = id.parse(created.body).id;
    const path = root + '/chats/' + chat;
    try {
      if (!replayOf)
        expect((await admin.call('POST', path + '/messages', { text: prompt })).status).toBe(202);
      await expect
        .poll(async () => (await admin.call('GET', path)).body, { timeout: 60_000 })
        .toMatchObject({ state: 'ready', sessions: [{ replies: [{ reply: answer }] }] });
      if (!deploymentId) expect((await platform.engineer.call('GET', path)).status).toBe(404);
      return chat;
    } finally {
      await admin.call('POST', path + '/end');
    }
  }

  try {
    const preview = async (pair: ConfigPair) =>
      (await admin.call('POST', deployments + '/preview', pair)).body;
    expect(await preview(previous)).toMatchObject({
      evaluated: false,
      warnings: ['Not evaluated'],
    });
    expect(await preview(selected)).toMatchObject({ evaluated: true, warnings: [] });
    const before = await admin.call('GET', deployments);
    const old = await askInChat(null, previous, 'Unknown.');
    await askInChat(null, selected, 'Blue.', old);
    expect((await admin.call('GET', deployments)).body).toEqual(before.body);
    const switched = await admin.call('PUT', deployments + '/' + chatId, {
      ...selected,
      confirmed: true,
    });
    expect(switched).toMatchObject({ status: 200, body: { ...selected, evaluated: true } });
    expect(await askApi()).toMatchObject({
      status: 200,
      body: { reply: 'Unknown.', config: previous },
    });
    const disabled = await admin.call('PUT', api, { enabled: false, confirmed: true });
    expect(disabled.status).toBe(200);
    expect(await askApi()).toMatchObject({
      status: 409,
      body: { error: { code: 'deployment_disabled' } },
    });
    await askInChat(chatId, selected, 'Blue.');
  } finally {
    await admin.call('DELETE', api + '/api-keys/' + app.id);
  }
}

test('one task shows all fifteen trials and saves the evaluated pins before a Chat-only release', async () => {
  const root = '/api/projects/' + platform.project;
  const { admin } = platform;
  const first = readFirstHarness(harnessesFolder).manifest;
  const { model, harness, pair } = await channelPair(
    admin,
    root,
    'Shop assistant',
    first.name,
    { memoryMode: 'on' },
    first.version,
  );
  const instructions = 'Use the refund limit as Shop assistant. Reference is blue.';
  const libraries = async () => ({
    models: modelConfigVersionSchema
      .array()
      .parse((await admin.call('GET', root + '/model-configs')).body),
    harnesses: harnessConfigVersionSchema
      .array()
      .parse((await admin.call('GET', root + '/harness-configs')).body),
  });
  const before = await libraries();
  const name = 'Apply a changed refund limit';
  const { taskId } = z.object({ taskId: z.guid() }).parse(
    (
      await platform.admin.call('POST', root + '/tasks', {
        taskSetId: platform.project,
        key: 'REFUND',
        name,
        reviewMode: 'none',
        tags: { focus: 'Refunds', measures: 'memory' },
      })
    ).body,
  );
  const path = root + '/tasks/' + taskId;
  await platform.admin.call('PUT', path + '/draft', {
    steps: [
      {
        prompt,
        answer: { finalAnswer: 'Blue.' },
        checks: [{ name: 'Updated limit', type: 'final_answer_equals', expected: 'Blue.' }],
      },
    ],
  });
  const { versionId } = z.object({ versionId: z.guid() }).parse(
    (
      await platform.admin.call('POST', path + '/versions', {
        basedOnVersionId: null,
        note: 'Changed limit',
      })
    ).body,
  );
  const version = root + '/task-versions/' + versionId;
  expect((await platform.admin.call('POST', version + '/validation')).status).toBe(201);
  await waitFor('validation', async () => {
    const { state } = z
      .object({ state: z.string() })
      .parse((await platform.admin.call('GET', version + '/validation')).body);
    if (state === 'failed') throw new Error('The refund answer did not validate');
    return state === 'passed' || undefined;
  });
  expect((await platform.admin.call('POST', version + '/ready')).status).toBe(201);
  expect(
    (
      await platform.admin.call('POST', root + '/task-sets/' + platform.project + '/versions', {
        note: 'Add refunds',
      })
    ).status,
  ).toBe(201);
  const address = await makeDraft(admin, platform.project, {
    main: [name],
    compared: [],
    trialsPerTask: { main: 5, other: 1 },
  });
  const applied = await admin.call('POST', address + '/matrix', {
    modelConfigVersionIds: [model.versionId],
    harnessConfigVersionIds: [harness.versionId],
    settings: {
      maxOutputTokens: [500],
      stepBudget: [15],
      instructions: ['', instructions, 'Use the refund limit as File analyst.', instructions],
    },
  });
  const { matrix, runs, trials } = matrixAnswerSchema.parse(applied.body);
  expect({ runs, trials }).toEqual({ runs: 3, trials: 15 });
  expect(matrix.cells[3]).toMatchObject({
    equivalentTo: matrix.cells[1]?.key,
    configVersionId: matrix.cells[1]?.configVersionId,
  });
  expect((await admin.call('POST', address + '/start', { seed: 7 })).status).toBe(202);
  const { countedAsFailures: results, taskSetVersionId } = await waitForResults(address);
  expect(results.method.comparisons).toBe(2);
  for (const comparison of results.comparisons) {
    expect(comparison).toMatchObject({
      verdict: 'no_verdict',
      stopped_by: [{ rule: 'too_few_main_tasks', main_tasks: 1, needed: 10 }],
    });
  }
  expect(await libraries()).toEqual(before);
  const reason = 'A different policy';
  expect(
    (
      await admin.call('POST', root + '/harness-configs/' + harness.configId + '/versions', {
        harnessBuildId: harness.harnessBuildId,
        baseVersionId: harness.versionId,
        reason,
        settings: { ...harness.settings, instructions: reason },
      })
    ).status,
  ).toBe(201);
  const viewer = await platform.decisionMaker();
  const { body } = await viewer.call('GET', address + '/results/tasks');
  expect(JSON.stringify(body)).not.toContain('Use the refund limit as');
  const tasks = taskResultsSchema.parse(body);
  expect(tasks).toMatchObject([{ name, taskVersionId: versionId }]);
  const rows = tasks[0]?.configs ?? [];
  expect(rows.map((r) => r.configVersionId)).toEqual(
    matrix.cells.slice(0, 3).map((c) => c.configVersionId),
  );
  const snapshot = await admin.call('GET', address + '/report');
  expect(snapshot.body).toMatchObject({
    setup: { matrix },
    taskVersions: [
      {
        name,
        versionId,
        number: 1,
        configs: rows.map(({ configVersionId }) => ({ configVersionId })),
      },
    ],
  });
  const snapshotConfig = reportAnswer
    .parse(snapshot.body)
    .configs.find((c) => c.versionId === matrix.cells[1]?.configVersionId);
  expect(snapshotConfig).toMatchObject({
    ...pair,
    harnessSettings: { ...harness.settings, instructions, stepBudget: 15 },
  });
  const exported = await viewer.call('GET', address + '/export?format=json');
  const file = z
    .object({
      taskSet: z.object({ id: z.guid(), number: z.number() }),
      trials: z.array(z.looseObject({ configVersionId: z.guid() })),
    })
    .parse(exported.body);
  expect(file.taskSet.id).toBe(taskSetVersionId);
  for (const row of rows)
    expect(file.trials.find((t) => t.configVersionId === row.configVersionId)).toMatchObject({
      taskVersionId: versionId,
      profile: row.profile,
    });
  for (const row of rows) {
    expect(row.config).toMatchObject(pair);
    expect(row.countedAsFailures).toMatchObject({
      passed: row.configVersionId === matrix.cells[1]?.configVersionId ? 5 : 0,
      scored: 5,
      notScored: 0,
      tokens: 4560,
      costUsd: null,
    });
    expect(row.countedAsFailures?.durationMs).toBeGreaterThan(0);
    expect(row.trials).toHaveLength(5);
  }
  const selected = rows.find((row) => row.countedAsFailures?.passed === 5);
  if (!selected) throw new Error('No config passed all five refund trials');
  const save = address + '/results/save-configs';
  const input = {
    configVersionId: selected.configVersionId,
    reason: 'All five repetitions passed',
  };
  const names = { modelName: 'Refund model', harnessName: 'Refund harness' };
  expect((await viewer.call('POST', save, { ...input, ...names })).status).toBe(403);
  expect(
    (await admin.call('POST', save, { ...input, ...names, configVersionId: harness.versionId }))
      .status,
  ).toBe(400);
  const library = await libraries();
  const one = await admin.call('POST', save, { ...input, modelName: 'Model alone' });
  expect(one.status).toBe(201);
  expect(one.body).not.toHaveProperty('harness');
  expect((await libraries()).harnesses).toEqual(library.harnesses);
  const other = await admin.call('POST', save, { ...input, harnessName: 'Harness alone' });
  expect(other.status).toBe(201);
  expect(other.body).not.toHaveProperty('model');
  const saved = savedConfigsSchema.parse(
    (await platform.engineer.call('POST', save, { ...input, ...names })).body,
  );
  expect(saved.model).toMatchObject({
    modelEntryVersionId: model.modelEntryVersionId,
    settings: { ...model.settings, maxOutputTokens: 500 },
  });
  expect(saved.harness).toMatchObject({
    harnessBuildId: harness.harnessBuildId,
    settings: { ...harness.settings, instructions, stepBudget: 15 },
  });
  if (!saved.model || !saved.harness) throw new Error('Missing saved versions');
  const after = await libraries();
  expect(after.models).toHaveLength(before.models.length + 2);
  expect(after.harnesses).toHaveLength(before.harnesses.length + 2);
  await tryRefundConfig(root, pair, {
    modelConfigVersionId: saved.model.versionId,
    harnessConfigVersionId: saved.harness.versionId,
  });
  expect((await viewer.call('GET', address + '/results/tasks')).body).toEqual(body);
  expect(await readResults(address)).toMatchObject({ countedAsFailures: results });
});

test('saving both sides is atomic and keeps the skill and seed versions used by the trial', async () => {
  const { admin, project } = platform;
  const root = '/api/projects/' + project;
  const first = readFirstHarness(harnessesFolder).manifest;
  const { model, harness } = await channelPair(
    admin,
    root,
    'Resource evidence',
    first.name,
    {},
    first.version,
  );
  const reason = 'Confirm resource pins';
  const files = (body: string) => [
    {
      path: 'SKILL.md',
      content: '---\nname: check-total\ndescription: Check orders.\n---\n' + body,
    },
  ];
  const resource = z.object({ id: z.guid(), versionId: z.guid() });
  const skill = resource.parse(
    (await admin.call('POST', root + '/skills', { reason, files: files('Read the receipt.') }))
      .body,
  );
  const seed = resource.parse(
    (
      await admin.call('POST', root + '/seed-memories', {
        name: 'Order policy',
        reason,
        text: 'Original order.',
      })
    ).body,
  );
  const address = await makeDraft(admin, project, { main: ['Order total'], compared: [] });
  const answer = await admin.call('POST', address + '/matrix', {
    modelConfigVersionIds: [model.versionId],
    harnessConfigVersionIds: [harness.versionId],
    settings: {
      skillVersionIds: [[], [skill.versionId]],
      memoryMode: ['on_from_seed'],
      seedMemoryVersionId: [seed.versionId],
    },
  });
  const { matrix } = matrixAnswerSchema.parse(answer.body);
  expect((await admin.call('POST', address + '/start', { seed: 1 })).status).toBe(202);
  await waitForResults(address);
  const skillPath = root + '/skills/' + skill.id;
  expect(
    (
      await admin.call('POST', skillPath + '/versions', {
        reason,
        files: files('Check the amount.'),
      })
    ).status,
  ).toBe(201);
  expect(
    (
      await admin.call('POST', root + '/seed-memories/' + seed.id + '/versions', {
        reason,
        text: 'New policy.',
      })
    ).status,
  ).toBe(201);
  const input = {
    configVersionId: matrix.cells[1]?.configVersionId,
    reason,
    modelName: 'Totals model',
    harnessName: 'Totals harness',
  };
  const save = () => admin.call('POST', address + '/results/save-configs', input);
  const models = async () => (await admin.call('GET', root + '/model-configs')).body;
  const before = await models();
  expect((await admin.call('POST', skillPath + '/archive')).status).toBe(201);
  expect((await save()).status).toBe(400);
  expect(await models()).toEqual(before);
  expect((await admin.call('POST', skillPath + '/restore')).status).toBe(201);
  expect(await save()).toMatchObject({
    status: 201,
    body: {
      model: { modelEntryVersionId: model.modelEntryVersionId },
      harness: {
        harnessBuildId: harness.harnessBuildId,
        settings: {
          skillVersionIds: [skill.versionId],
          seedMemoryVersionId: seed.versionId,
          memoryMode: 'on_from_seed',
        },
      },
    },
  });
});

test.each(['measure', 'grader', 'off'] as const)(
  'the grid uses locked grouping %s and leaves unknown costs and missing rates empty',
  async (groupBy) => {
    // All tasks use the same check type. Slow check has two checks of that type.
    const address = await start({
      main: ['Missing price', 'Slow check'],
      other: ['Recall 11, both models'],
      analysis: { groupBy },
    });
    const { countedAsFailures, leftOut } = await waitForResults(address);
    const tasks = taskResultsSchema.parse(
      (await platform.admin.call('GET', address + '/results/tasks')).body,
    );
    const slow = tasks.find((t) => t.name === 'Slow check');
    expect(slow?.configs).toHaveLength(2);
    for (const config of slow?.configs ?? []) {
      expect(config.countedAsFailures).toMatchObject({ passed: 0, scored: 1, notScored: 0 });
      expect(config.leftOut).toMatchObject({
        passed: 0,
        scored: 0,
        notScored: 1,
        costUsd: null,
        tokens: null,
        durationMs: null,
      });
    }
    for (const config of countedAsFailures.configs) {
      if (groupBy === 'off') {
        expect(config.groups).toEqual([]);
      } else {
        const expected =
          groupBy === 'measure'
            ? [
                { group: 'control', pass_rate: { value: 0.5 } },
                { group: 'memory', pass_rate: { value: 1 } },
              ]
            : [{ group: 'final_answer_matches', pass_rate: { value: 2 / 3 } }];
        expect(config.groups).toMatchObject(expected.map((one) => ({ ...one, grouping: groupBy })));
        expect(config.groups[0]?.figures.cost_per_trial_usd).toMatchObject({ state: 'missing' });
        expect(config.groups[0]?.changes?.cost_per_trial_usd ?? null).toBeNull();
      }
    }
    if (groupBy !== 'off') {
      expect(leftOut.configs[0]?.groups[0]?.pass_rate).toMatchObject({ value: 1 });
    }
  },
);

test('cancelling the experiment stops the verdict in both forms even when no trial ended', async () => {
  await platform.compose('pause', 'orchestrator');
  let address: string;
  try {
    address = await start({ main: ['Recall 01, second model only'] });
    await platform.admin.call('POST', address + '/pause');
    const runs = '/api/projects/' + platform.project + '/runs';
    expect(
      z.object({ runs: z.array(z.unknown()) }).parse((await platform.admin.call('GET', runs)).body)
        .runs[0],
    ).toMatchObject({ state: 'paused', passRate: null, verdict: null });
    expect((await platform.admin.call('POST', `${address}/cancel`)).status).toBe(200);
  } finally {
    await platform.compose('unpause', 'orchestrator');
  }
  const { countedAsFailures, leftOut } = await waitForResults(address);
  expect(
    z
      .object({ runs: z.array(z.unknown()) })
      .parse((await platform.admin.call('GET', '/api/projects/' + platform.project + '/runs')).body)
      .runs[0],
  ).toMatchObject({ verdict: 'no_verdict' });
  expect(await listed(address)).toMatchObject({ state: 'cancelled', verdicts: [] });
  for (const form of [countedAsFailures, leftOut]) {
    expect(form.comparisons[0]).toMatchObject({
      verdict: 'no_verdict',
      main_tasks: null,
      stopped_by: [
        {
          rule: 'cancelled',
          fix: 'Run the experiment again: a cancelled one never gets a verdict.',
        },
      ],
    });
  }
});
test('a repeat of a completed experiment reaches the same verdicts with a fresh seed', async () => {
  const address = await start({ main: recall });
  const original = await waitForResults(address);
  const { id } = madeExperimentSchema.parse(
    (await platform.admin.call('POST', address + '/repeats')).body,
  );
  const again = await waitForResults(`/api/projects/${platform.project}/experiments/${id}`);
  for (const form of ['countedAsFailures', 'leftOut'] as const) {
    expect(again[form].method.seed).not.toBe(original[form].method.seed);
    expect(again[form].comparisons.map((one) => one.verdict)).toEqual(
      original[form].comparisons.map((one) => one.verdict),
    );
    expect(again[form].comparisons[0]?.verdict).toBe('better');
  }
});

test('equivalent OpenCode 1.19.6 choices share trial evidence when previewing a deployment', async () => {
  const { admin, project } = platform;
  const root = '/api/projects/' + project;
  const { model, harness, pair } = await channelPair(
    admin,
    root,
    'OpenCode defaults',
    'opencode',
    {},
    '1.19.6',
  );
  const alternative = harnessConfigVersionSchema.parse(
    (
      await admin.call('POST', root + '/harness-configs', {
        name: 'Selected tools',
        harnessBuildId: harness.harnessBuildId,
        reason: 'Use the same tools explicitly',
        settings: { tools: ['terminal', 'files'], skills: 'profile_only' },
      })
    ).body,
  );
  const selection = { ...pair, harnessConfigVersionId: alternative.versionId };
  const preview = async (choice: ConfigPair) =>
    (await admin.call('POST', root + '/deployments/preview', choice)).body;
  expect(await preview(selection)).toMatchObject({ evaluated: false });
  const address = await makeDraft(admin, project, {
    baseline: null,
    compared: [],
    main: ['Order total'],
  });
  const applied = await admin.call('POST', address + '/matrix', {
    modelConfigVersionIds: [model.versionId],
    harnessConfigVersionIds: [harness.versionId],
    settings: { tools: [null, ['files', 'terminal'], []], skills: ['off', 'profile_only'] },
  });
  expect(applied.body).toMatchObject({ runs: 2, trials: 2 });
  expect((await admin.call('POST', address + '/start', { seed: 1 })).status).toBe(202);
  await waitForResults(address);
  expect(await preview(selection)).toMatchObject({ evaluated: true });
  // The saved source also loads the harness's own skills. Neither scored run did.
  expect(await preview(pair)).toMatchObject({ evaluated: false });
});
