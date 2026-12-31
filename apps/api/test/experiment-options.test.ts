import { Database } from '../src/database/database.js';
import { readCallTotals } from '../src/trials/call-totals.js';
import { runUsage, traceCost } from '../src/reports/trace-cost.js';
import { registryPrices } from '../src/experiments/registry-prices.js';
import { readSpend } from '../src/experiments/spend.js';
import { describeCall } from '../src/orchestrator/attempt-trace.js';
import { parseTraceEvent } from '@goblet/contracts';
import { toJson } from '../src/database/to-json.js';

import { containsRow } from './contains-row.js';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { newPassword, Visitor, type StartedApi, startApi } from './platform.js';
let api: StartedApi;
let admin: Visitor;
let engineer: Visitor;
let secondEngineer: Visitor;
let project: string;

beforeAll(async () => {
  api = await startApi({ TEST_ACCOUNTS_PASSWORD: newPassword(), TEST_TASKS: '1' });
  ({ admin, projectId: project } = api);
  engineer = await api.signIn('engineer');
  secondEngineer = await api.signIn('second-engineer');
});

afterAll(() => api.stop());

const small = { main: ['Recall 01, second model only'] };
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  modelConfigVersionSchema,
  harnessConfigVersionSchema,
} from '../src/configs/config.schema.js';
import { matrixAnswerSchema } from '../src/experiments/matrix.schema.js';

const path = () => `/api/projects/${project}`;
const libraryModel = async (name: string) => {
  const model = modelConfigVersionSchema
    .array()
    .parse(await engineer.read('GET', path() + '/model-configs'))
    .find((v) => v.name === name);
  if (!model) throw new Error('Missing ' + name);
  return model;
};
const pinModel = async (name: string, modelEntryVersionId: string) => {
  const input = { name, modelEntryVersionId, reason: 'Pin this version' };
  await admin.ok(201, 'POST', path() + '/model-configs', input);
};

test('a matrix previews without writing, excludes invalid settings and counts an equivalent baseline only once', async () => {
  const address = await makeDraft(engineer, project, small);
  const { plan } = await readExperiment(engineer, address);
  const saved = async (kind: string) =>
    (await engineer.call('GET', path() + '/' + kind + '-configs')).body;
  const models = modelConfigVersionSchema.array().parse(await saved('model'));
  const allHarnesses = await saved('harness');
  const harnesses = harnessConfigVersionSchema
    .array()
    .parse(allHarnesses)
    .filter((h) => h.name === 'House harness' || h.name === 'Second build');
  expect(new Set(harnesses.map((h) => h.harnessBuildId)).size).toBe(2);
  expect(models).toHaveLength(2);
  const prices = Object.fromEntries(
    models.map(({ modelEntryId }) => [
      modelEntryId,
      { inputUsdPerMillion: 1, outputUsdPerMillion: 5 },
    ]),
  );
  await engineer.call('PUT', address, { name: 'Matrix', plan: { ...plan, prices } });
  const matrix = {
    modelConfigVersionIds: models.map((m) => m.versionId),
    harnessConfigVersionIds: harnesses.map((h) => h.versionId),
    settings: { stepBudget: [30, 41, 42, -1, 30] },
  };
  const apply = async (suffix = '') =>
    matrixAnswerSchema.parse(await engineer.read('POST', address + '/matrix' + suffix, matrix));
  const preview = await apply('/preview');
  const omitted = preview.matrix.cells.filter((c) => c.reason !== null);
  expect(omitted).toHaveLength(4);
  for (const c of omitted) {
    expect(c.selection.overrides.stepBudget).toBe(-1);
    expect(c.reason).toMatch(/step budget/i);
    expect(c.selected).toBe(false);
  }
  expect(preview).toMatchObject({ runs: 12, trials: 12, plannedComparisons: 11 });
  expect(preview.estimate.costUsd).toBeCloseTo(1.2);
  expect((await readExperiment(engineer, address)).plan).toEqual({ ...plan, prices });
  const made = await apply();
  expect(made.estimate.costUsd).toBe(preview.estimate.costUsd);
  const cells = made.matrix.cells;
  const baseline = cells.find((c) => c.key === made.matrix.baseline);
  if (!baseline?.configVersionId) throw new Error('Missing matrix baseline');
  expect(cells).toEqual(
    containsRow({ equivalentTo: baseline.key, configVersionId: baseline.configVersionId }),
  );
  const distinct = cells.filter((c) => c.selected && !c.equivalentTo && c.key !== baseline.key);
  const after = (await readExperiment(engineer, address)).plan;
  expect(after.baselineId).toBe(baseline.configVersionId);
  expect(after.compared.map((c) => c.configVersionId)).toEqual(
    distinct.map((c) => c.configVersionId),
  );
  expect(await saved('model')).toEqual(models);
  expect(await saved('harness')).toEqual(allHarnesses);
});
test('the same stream follows a start and cancellation without disclosing outcomes', async () => {
  const address = await makeDraft(engineer, project, small);
  const stream = engineer.follow(address + '/progress/stream');
  expect((await stream.next()).value?.data).toMatchObject({ state: 'draft' });
  await engineer.call('POST', address + '/start', {});
  const progress = (await engineer.call('GET', address + '/progress')).body;
  expect(progress).toMatchObject({
    state: 'running',
    counts: { finished: 0, running: 0, waiting: 2, notScored: 0, total: 2 },
    spendUsd: 0,
    spendTokens: 0,
  });
  expect(JSON.stringify(progress)).not.toMatch(/pass|fail/i);
  expect((await stream.next()).value?.data).toEqual(progress);
  await engineer.call('POST', address + '/cancel', {});
  expect((await stream.next()).value?.data).toMatchObject({ state: 'cancelled' });
  expect((await stream.next()).done).toBe(true);
});

test('a dollar cap must fit when saved, locked and raised, tokens are independent', async () => {
  const set = (amountUsd: number | null) => admin.call('PUT', path() + '/budget', { amountUsd });
  const draft = await makeDraft(engineer, project, small);
  const { name, plan } = await readExperiment(engineer, draft);
  plan.execution.spendingCap = { unit: 'usd', amount: 10 };
  for (const name of ['House model', 'Second model'])
    plan.prices[(await libraryModel(name)).modelEntryId] = {
      inputUsdPerMillion: 1,
      outputUsdPerMillion: 1,
    };
  expect((await set(8)).body).toMatchObject({ leftUsd: 8, alertAtUsd: 6.4 });
  expect((await admin.call('GET', '/api/activity?action=setting_changed')).body).toMatchObject({
    entries: containsRow({ targetName: 'Project budget' }),
  });
  await engineer.ok(409, 'PUT', draft, { name, plan });
  await set(10);
  await engineer.ok(200, 'PUT', draft, { name, plan });
  await set(9);
  await engineer.ok(409, 'POST', draft + '/start');
  await set(10);
  await engineer.ok(202, 'POST', draft + '/start');
  await engineer.ok(409, 'PUT', draft + '/spending-cap', { unit: 'usd', amount: 11 });
  const tokens = await makeDraft(engineer, project, small);
  await engineer.ok(202, 'POST', tokens + '/start');
  await set(0);
  expect((await readExperiment(admin, tokens)).pause?.reason).toBe('project_budget');
  await engineer.ok(409, 'POST', tokens + '/resume');
  await set(20);
  expect((await readExperiment(admin, tokens)).state).toBe('running');
  await engineer.ok(403, 'PUT', path() + '/budget', { amountUsd: null });
  await set(0);
  expect((await readExperiment(admin, tokens)).pause?.reason).toBe('project_budget');
  await set(null);
  expect((await readExperiment(admin, tokens)).state).toBe('running');
});
test('a draft has no verdict to follow up', async () => {
  const draft = await makeDraft(engineer, project, small);
  await engineer.ok(409, 'POST', draft + '/follow-up', { gapPoints: 10 });
});
import { setupSchema } from '../src/experiments/options.schema.js';
import { madeExperimentSchema } from '../src/experiments/experiment.schema.js';
import { limitsInForceSchema } from '../src/experiment-limits/experiment-limits.schema.js';
test('a shared setup keeps the plan except the hypothesis and flags newly lowered limits', async () => {
  const draft = await makeDraft(engineer, project, small);
  const { id: experimentId, plan } = await readExperiment(engineer, draft);
  const url = path() + '/saved-setups';
  const save = () =>
    engineer.call('POST', url, { experimentId, name: 'Recall', includeMatrix: true });
  const setup = setupSchema.parse((await save()).body);
  expect(setup.plan).not.toHaveProperty('hypothesis');
  expect((await save()).status).toBe(409);
  expect((await secondEngineer.call('GET', url)).body).toContainEqual(setup);
  const limitsUrl = '/api/experiment-limits';
  const { limits } = limitsInForceSchema.parse(await admin.read('GET', limitsUrl));
  try {
    await admin.call('POST', limitsUrl, { ...limits, concurrentTrials: 1 });
    const answer = madeExperimentSchema.parse(
      await secondEngineer.read('POST', path() + '/experiments', {
        name: 'Again',
        savedSetupId: setup.id,
      }),
    );
    expect(answer.notMatched).toMatchObject([{ name: 'concurrentTrials' }]);
    const again = await readExperiment(secondEngineer, path() + '/experiments/' + answer.id);
    const { tasks, trialsPerTask, execution, analysis } = plan;
    expect(again.plan).toMatchObject({
      hypothesis: '',
      tasks,
      trialsPerTask,
      execution,
      analysis,
      matrix: {
        cells: plan.matrix?.cells.map(({ selection, selected }) => ({ selection, selected })),
      },
    });
  } finally {
    await admin.call('POST', limitsUrl, limits);
  }
  await secondEngineer.ok(403, 'DELETE', url + '/' + setup.id);
  await engineer.ok(204, 'DELETE', url + '/' + setup.id);
});

import { defaultsSchema } from '../src/experiments/options.schema.js';
import { z } from 'zod';
import { editModel } from './edit-model.js';
test('project values become reset targets, task review starts there and a disabled model is flagged', async () => {
  const url = path() + '/defaults';
  const { problems, ...original } = defaultsSchema.parse(await admin.read('GET', url));
  expect(problems).toEqual([]);
  const modelConfig = modelConfigVersionSchema
    .array()
    .parse(await admin.read('GET', path() + '/model-config-versions'))
    .find((v) => v.name === 'House model');
  const harness = harnessConfigVersionSchema
    .array()
    .parse(await admin.read('GET', path() + '/harness-config-versions'))
    .find((v) => v.name === 'House harness');
  if (!modelConfig || !harness) throw new Error('No saved pair');
  const pair = {
    modelConfigVersionId: modelConfig.versionId,
    harnessConfigVersionId: harness.versionId,
  };
  const input = {
    ...pair,
    trialsPerTask: { main: 7, other: 2 },
    execution: { ...original.execution, concurrentTrials: 2 },
    analysis: { ...original.analysis, confidenceLevel: 90 },
    reviewMode: 'human_only',
  };
  await engineer.ok(403, 'PUT', url, input);
  expect((await admin.call('PUT', url, input)).body).toMatchObject({ problems: [] });
  expect((await admin.call('GET', '/api/activity?action=setting_changed')).body).toMatchObject({
    entries: containsRow({ targetName: 'Project defaults' }),
  });
  expect((await admin.call('GET', path() + '/review-policy')).body).toMatchObject({
    startingMode: 'human_only',
  });
  const create = async () => {
    const { id } = madeExperimentSchema.parse(
      await engineer.read('POST', path() + '/experiments', { name: 'From defaults' }),
    );
    return readExperiment(engineer, path() + '/experiments/' + id);
  };
  const first = await create();
  expect(first.plan).toMatchObject({
    trialsPerTask: input.trialsPerTask,
    execution: input.execution,
    analysis: input.analysis,
  });
  expect(first.review.settings.trialsPerMainTask.source).toBe('project');
  expect(first.review.settings.suggestFailureCauses.source).toBe('platform default');
  const preview = await engineer.call('GET', path() + '/experiments/' + first.id + '/copy-preview');
  expect(preview.body).toMatchObject({ settings: [] });
  expect(first.plan.baselineId).toBeTruthy();
  expect(first.plan.matrix?.cells).toMatchObject([
    {
      selection: { ...pair, overrides: {} },
      selected: true,
      configVersionId: first.plan.baselineId,
      resolved: { harnessSettings: { memoryMode: 'on' } },
    },
  ]);
  expect((await create()).plan.baselineId).not.toBe(first.plan.baselineId);
  first.plan.trialsPerTask.main = 8;
  const address = path() + '/experiments/' + first.id;
  await engineer.call('PUT', address, { name: first.name, plan: first.plan });
  expect((await readExperiment(engineer, address)).review.settings.trialsPerMainTask).toEqual({
    value: 8,
    source: 'this experiment',
    reset: { value: 7, source: 'project' },
  });
  const tasks = path() + '/tasks';
  await admin.call('POST', tasks, {
    key: 'DEFAULT-1',
    taskSetId: project,
    name: 'Starting review',
    tags: { focus: 'Analysis', measures: 'skill' },
  });
  const list = z
    .array(z.object({ key: z.string(), reviewMode: z.string() }))
    .parse(await admin.read('GET', tasks));
  expect(list.find((t) => t.key === 'DEFAULT-1')?.reviewMode).toBe('human_only');
  const model = '/api/model-entries/' + modelConfig.modelEntryId;
  await admin.call('POST', model + '/disable');
  try {
    expect(defaultsSchema.parse(await engineer.read('GET', url)).problems).toMatchObject([
      { field: 'baseline' },
    ]);
    expect((await create()).plan.baselineId).toBeNull();
    expect((await readExperiment(engineer, address)).plan.baselineId).toBe(first.plan.baselineId);
  } finally {
    await admin.call('POST', model + '/approve');
    await admin.call('PUT', url, original);
  }
});

test('an ordinary draft uses the dated model entry prices and keeps explicit prices', async () => {
  const base = await libraryModel('House model');
  const { change, restore } = await editModel(admin, base.modelEntryId);
  try {
    const pin = await change({
      inputPricePerMillion: 0.3,
      outputPricePerMillion: 1.2,
      priceDate: '2026-12-01',
    });
    await pinModel('Dated prices', pin);
    const address = await makeDraft(engineer, project, {
      ...small,
      baseline: ['Dated prices', 'House harness'],
    });
    const { plan, estimate, name } = await readExperiment(engineer, address);
    expect(plan.prices[pin]).toEqual({
      catalog: true,
      inputUsdPerMillion: 0.3,
      outputUsdPerMillion: 1.2,
    });
    expect(estimate?.configs[0]?.costUsd).toBeCloseTo(0.027);
    plan.prices[base.modelEntryId] = { inputUsdPerMillion: 2, outputUsdPerMillion: 3 };
    await engineer.ok(200, 'PUT', address, { plan, name });
    expect((await readExperiment(engineer, address)).estimate?.configs[0]?.costUsd).toBeCloseTo(
      0.13,
    );
  } finally {
    await restore();
  }
});

test('archiving one of two tasks blocks the draft until restored', async () => {
  const address = await makeDraft(engineer, project, {
    ...small,
    other: ['Recall 02, second model only'],
  });
  const { plan } = await readExperiment(engineer, address);
  const task = z
    .object({ taskId: z.guid() })
    .parse(
      await engineer.read('GET', path() + '/task-versions/' + (plan.tasks[0]?.taskVersionId ?? '')),
    );
  const target = path() + '/items/task/' + task.taskId;
  await admin.ok(201, 'POST', target + '/archive');
  try {
    expect((await readExperiment(engineer, address)).review.ready).toBe(false);
    await engineer.ok(409, 'POST', address + '/start');
  } finally {
    await admin.ok(201, 'POST', target + '/restore');
  }
  expect((await readExperiment(engineer, address)).review.ready).toBe(true);
});

test('new experiments lock cache rates, preserve full token counts and prefer reported charges', async () => {
  const db = api.app.get(Database);
  const base = await libraryModel('House model');
  const { path, change, restore } = await editModel(admin, base.modelEntryId);
  try {
    const unpriced = {
      realModel: 'sample',
      inputPricePerMillion: null,
      outputPricePerMillion: null,
      cachedInputPricePerMillion: null,
    };
    const pin = await change(unpriced);
    await pinModel('Cache rates', pin);
    const rates = {
      ...unpriced,
      priceUnpricedPins: true,
      priceDate: '2026-12-30',
      inputPricePerMillion: 0.105,
      cachedInputPricePerMillion: 0.0125,
      outputPricePerMillion: 0.3,
    };
    await change(rates);
    const estimate = path + '/estimate?inputTokens=1000&outputTokens=100&cachedInputTokens=';
    expect((await admin.call('GET', estimate + '600')).body).toEqual({ estimate: 0.0000795 });
    await admin.ok(400, 'GET', estimate + '1001');
    expect((await registryPrices(db, {}, [pin]))[pin]).toEqual({
      catalog: true,
      inputUsdPerMillion: 0.105,
      cachedInputUsdPerMillion: 0.0125,
      outputUsdPerMillion: 0.3,
    });
    const address = await makeDraft(engineer, project, {
      ...small,
      baseline: ['Cache rates', 'House harness'],
    });
    const { baselineId } = (await readExperiment(engineer, address)).plan;
    if (!baselineId) throw new Error('Missing baseline');
    const experimentId = address.split('/').at(-1) ?? '';
    await engineer.ok(202, 'POST', address + '/start', {});
    const trial = await db.trial.findFirstOrThrow({
      where: { run: { experimentId, configVersionId: baselineId } },
    });
    const attempt = await db.attempt.create({
      data: { trialId: trial.id, number: 1, state: 'completed', ending: 'passed' },
    });
    const event = parseTraceEvent({
      type: 'model_call',
      time: new Date().toISOString(),
      real_model: 'sample',
      settings_sent: {
        model: 'sample',
        temperature: 0.2,
        thinking_effort: 'low',
        max_output_tokens: 1024,
      },
      input_tokens: 1000,
      cached_input_tokens: 600,
      output_tokens: 100,
      cost_usd: null,
      duration_ms: 10,
      rate_limit_wait_ms: 0,
      retries: 0,
      ending: 'answered',
    });
    if (event.type !== 'model_call' || !trial.runId) throw new Error('Missing trace or run');
    const key = { attemptId: attempt.id, position: 1 };
    await db.traceEvent.create({ data: { ...key, event: toJson(event) } });
    await db.modelCall.create({
      data: { ...key, at: event.time, purpose: 'agent', ...describeCall(event) },
    });
    await change({ ...rates, cachedInputPricePerMillion: 1 });
    const usage = async () => (await readCallTotals(db, trial.id, experimentId)).ofTrial;
    const expected = (400 * 0.105 + 600 * 0.0125 + 100 * 0.3) / 1e6;
    expect(await usage()).toMatchObject({
      inputTokens: 1000,
      cachedInputTokens: 600,
      outputTokens: 100,
      costUsd: expected,
    });
    expect((await readSpend(db, experimentId)).budget(null)).toMatchObject({
      tokens: 1100,
      costUsd: expected,
    });
    const cost = async () => traceCost(db, experimentId, trial.runId ?? '');
    expect(await cost()).toMatchObject({
      baselineCalls: 1,
      baselinePriced: 1,
      baselineUsd: expected,
    });
    // A call that the time limit cut off has no usage. The known cost of the others still shows.
    const cut = { ...key, position: 2 };
    const cancelled: typeof event = {
      ...event,
      real_model: null,
      input_tokens: null,
      cached_input_tokens: null,
      output_tokens: null,
      ending: 'cancelled',
    };
    await db.traceEvent.create({ data: { ...cut, event: toJson(cancelled) } });
    await db.modelCall.create({
      data: { ...cut, at: event.time, purpose: 'agent', ...describeCall(cancelled) },
    });
    expect(await cost()).toMatchObject({
      baselineCalls: 2,
      baselinePriced: 1,
      baselineUsd: expected,
    });
    await db.modelCall.delete({ where: { attemptId_position: cut } });
    expect((await runUsage(db, [trial.runId])).get(trial.id)).toMatchObject({
      tokens: 1100,
      usd: expected,
    });
    const where = { attemptId_position: key };
    await db.modelCall.update({ where, data: { cachedInputTokens: null } });
    expect((await usage()).costUsd).toBe(0.000135);
    await db.modelCall.update({ where, data: { costUsd: 0.05 } });
    expect((await usage()).costUsd).toBe(0.05);
  } finally {
    await restore();
  }
});
