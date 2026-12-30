import { Database } from '../src/database/database.js';
import { modelSchema } from '../src/models/models.schema.js';
import { readCallTotals } from '../src/trials/call-totals.js';
import { runUsage, traceCost } from '../src/reports/trace-cost.js';
import { registryPrices } from '../src/experiments/registry-prices.js';
import { readSpend } from '../src/experiments/spend.js';
import { describeCall } from '../src/orchestrator/attempt-trace.js';
import { parseTraceEvent } from '@goblet/contracts';
import { toJson } from '../src/database/to-json.js';

import { containsRow } from './contains-row.js';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { newPassword, Platform, sampleProject, usePasswordLink, Visitor } from './platform.js';
const testPassword = newPassword();
let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;
let engineer: Visitor;
let secondEngineer: Visitor;
let project: string;

beforeAll(async () => {
  platform = await Platform.start({ TEST_ACCOUNTS_PASSWORD: testPassword, TEST_TASKS: '1' });
  const started = await platform.startApi();
  ({ app } = started);
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  engineer = new Visitor(started.origin);
  await engineer.signIn('engineer@test.example', testPassword);
  secondEngineer = new Visitor(started.origin);
  await secondEngineer.signIn('second-engineer@test.example', testPassword);
  project = await sampleProject(engineer);
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

const small = { main: ['Recall 01, second model only'] };
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  coverageSchema,
  modelConfigVersionSchema,
  harnessConfigVersionSchema,
  configVersionListSchema,
} from '../src/configs/config.schema.js';
import { matrixAnswerSchema } from '../src/experiments/matrix.schema.js';

const path = () => `/api/projects/${project}`;
const versions = async () =>
  configVersionListSchema.parse((await engineer.call('GET', path() + '/config-versions')).body);
test('a draft protects both configs and cannot start with an archived choice', async () => {
  const address = await makeDraft(engineer, project, small, 'Keep both choices');
  const draft = await readExperiment(engineer, address);
  for (const id of [draft.plan.baselineId, draft.plan.compared[0]?.configVersionId]) {
    const config = (await versions()).find((v) => v.versionId === id);
    if (!config) throw new Error('Missing planned config');
    const item = path() + '/items/config/' + config.configId;
    expect((await admin.call('GET', path() + '/items?show=unused')).body).not.toContainEqual(
      expect.objectContaining({ id: config.configId }),
    );
    const refused = await admin.call('DELETE', item);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({
      dependents: containsRow({ kind: 'experiment', id: draft.id, name: 'Keep both choices' }),
    });
    expect((await admin.call('POST', item + '/archive')).status).toBe(201);
    try {
      expect((await engineer.call('GET', address + '/copy-preview')).body).toMatchObject({
        configs: containsRow({ versionId: id, misfits: ['This config is archived.'] }),
      });
      const coverage = coverageSchema.parse(
        (await admin.call('GET', path() + '/config-coverage')).body,
      );
      expect(coverage.versions.find((v) => v.versionId === id)?.modelState).toBe('approved');
      const blocked = await readExperiment(engineer, address);
      expect(blocked.review.ready).toBe(false);
      expect(blocked.review.readiness).toContainEqual({
        state: 'blocked',
        text:
          (id === draft.plan.baselineId ? 'The baseline' : 'Compared config Second model') +
          ' is archived or deleted. Restore it or choose another config.',
      });
      expect(blocked.estimate).toBeNull();
      expect((await engineer.call('POST', address + '/start', {})).status).toBe(409);
    } finally {
      await admin.call('POST', item + '/restore');
    }
    expect((await readExperiment(engineer, address)).review.ready).toBe(true);
  }
  await admin.call('DELETE', path() + '/items/experiment/' + draft.id);
});

test('the old grid cannot preview or save library entries even from an existing standalone baseline', async () => {
  const address = await makeDraft(engineer, project, small);
  const { plan } = await readExperiment(engineer, address);
  const before = await versions();
  const base = before.find((v) => v.versionId === plan.baselineId);
  if (!base) throw new Error('Missing baseline');
  const grid = {
    baselineId: base.versionId,
    harnessBuildIds: [base.harnessBuildId],
    modelEntryIds: [base.modelEntryId],
    settings: { stepBudget: [41, 42] },
  };
  for (const path of ['/grid/preview', '/grid'])
    expect((await engineer.call('POST', address + path, grid)).status).toBe(404);
  expect(await versions()).toEqual(before);
  expect((await readExperiment(engineer, address)).plan).toEqual(plan);
});

test('a matrix previews without writing, excludes invalid settings and counts an equivalent baseline only once', async () => {
  const address = await makeDraft(engineer, project, small);
  const { plan } = await readExperiment(engineer, address);
  const before = await versions();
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
    matrixAnswerSchema.parse(
      (await engineer.call('POST', address + '/matrix' + suffix, matrix)).body,
    );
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
  expect(await versions()).toEqual(before);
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
  expect(await versions()).toEqual(before);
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
  for (const v of await versions())
    plan.prices[v.modelEntryId] = { inputUsdPerMillion: 1, outputUsdPerMillion: 1 };
  expect((await set(8)).body).toMatchObject({ leftUsd: 8, alertAtUsd: 6.4 });
  expect((await admin.call('GET', '/api/activity?action=setting_changed')).body).toMatchObject({
    entries: containsRow({ targetName: 'Project budget' }),
  });
  expect((await engineer.call('PUT', draft, { name, plan })).status).toBe(409);
  await set(10);
  expect((await engineer.call('PUT', draft, { name, plan })).status).toBe(200);
  await set(9);
  expect((await engineer.call('POST', draft + '/start')).status).toBe(409);
  await set(10);
  expect((await engineer.call('POST', draft + '/start')).status).toBe(202);
  expect(
    (await engineer.call('PUT', draft + '/spending-cap', { unit: 'usd', amount: 11 })).status,
  ).toBe(409);
  const tokens = await makeDraft(engineer, project, small);
  expect((await engineer.call('POST', tokens + '/start')).status).toBe(202);
  await set(0);
  expect((await readExperiment(admin, tokens)).pause?.reason).toBe('project_budget');
  expect((await engineer.call('POST', tokens + '/resume')).status).toBe(409);
  await set(20);
  expect((await readExperiment(admin, tokens)).state).toBe('running');
  expect((await engineer.call('PUT', path() + '/budget', { amountUsd: null })).status).toBe(403);
  await set(0);
  expect((await readExperiment(admin, tokens)).pause?.reason).toBe('project_budget');
  await set(null);
  expect((await readExperiment(admin, tokens)).state).toBe('running');
});
test('a draft has no verdict to follow up', async () => {
  const draft = await makeDraft(engineer, project, small);
  expect((await engineer.call('POST', draft + '/follow-up', { gapPoints: 10 })).status).toBe(409);
});
import { setupSchema } from '../src/experiments/options.schema.js';
import { madeExperimentSchema } from '../src/experiments/experiment.schema.js';
import { limitsInForceSchema } from '../src/experiment-limits/experiment-limits.schema.js';
test('a shared setup keeps the plan except the hypothesis and flags newly lowered limits', async () => {
  const draft = await makeDraft(engineer, project, small);
  const { id: experimentId, plan } = await readExperiment(engineer, draft);
  const url = path() + '/saved-setups';
  const save = () => engineer.call('POST', url, { experimentId, name: 'Recall' });
  const setup = setupSchema.parse((await save()).body);
  expect(setup.plan).not.toHaveProperty('hypothesis');
  expect((await save()).status).toBe(409);
  expect((await secondEngineer.call('GET', url)).body).toContainEqual(setup);
  const limitsUrl = '/api/experiment-limits';
  const { limits } = limitsInForceSchema.parse((await admin.call('GET', limitsUrl)).body);
  try {
    await admin.call('POST', limitsUrl, { ...limits, concurrentTrials: 1 });
    const answer = madeExperimentSchema.parse(
      (
        await secondEngineer.call('POST', path() + '/experiments', {
          name: 'Again',
          savedSetupId: setup.id,
        })
      ).body,
    );
    expect(answer.notMatched).toMatchObject([{ name: 'concurrentTrials' }]);
    expect(
      (await readExperiment(secondEngineer, path() + '/experiments/' + answer.id)).plan,
    ).toEqual({ ...plan, hypothesis: '' });
  } finally {
    await admin.call('POST', limitsUrl, limits);
  }
  expect((await secondEngineer.call('DELETE', url + '/' + setup.id)).status).toBe(403);
  expect((await engineer.call('DELETE', url + '/' + setup.id)).status).toBe(204);
});

import { defaultsSchema } from '../src/experiments/options.schema.js';
import { z } from 'zod';
test('project defaults reject retired task grouping and implicit profile selection', async () => {
  const url = path() + '/defaults';
  const { problems, ...input } = defaultsSchema.parse((await admin.call('GET', url)).body);
  expect(problems).toEqual([]);
  for (const update of [
    { analysis: { ...input.analysis, groupBy: 'agent' } },
    { settings: { profiles: { mode: 'each_agents_own', versions: [] } } },
  ])
    expect((await admin.call('PUT', url, { ...input, ...update })).status).toBe(400);
});
test('project values become reset targets, task review starts there and a disabled model is flagged', async () => {
  const url = path() + '/defaults';
  const { problems, ...original } = defaultsSchema.parse((await admin.call('GET', url)).body);
  expect(problems).toEqual([]);
  const modelConfig = modelConfigVersionSchema
    .array()
    .parse((await admin.call('GET', path() + '/model-config-versions')).body)
    .find((v) => v.name === 'House model');
  const harness = harnessConfigVersionSchema
    .array()
    .parse((await admin.call('GET', path() + '/harness-config-versions')).body)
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
  expect((await engineer.call('PUT', url, input)).status).toBe(403);
  expect((await admin.call('PUT', url, input)).body).toMatchObject({ problems: [] });
  expect((await admin.call('GET', '/api/activity?action=setting_changed')).body).toMatchObject({
    entries: containsRow({ targetName: 'Project defaults' }),
  });
  expect((await admin.call('GET', path() + '/review-policy')).body).toMatchObject({
    startingMode: 'human_only',
  });
  const create = async () => {
    const { id } = madeExperimentSchema.parse(
      (await engineer.call('POST', path() + '/experiments', { name: 'From defaults' })).body,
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
  expect(await versions()).not.toContainEqual(
    expect.objectContaining({ versionId: first.plan.baselineId }),
  );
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
    .parse((await admin.call('GET', tasks)).body);
  expect(list.find((t) => t.key === 'DEFAULT-1')?.reviewMode).toBe('human_only');
  const model = '/api/model-entries/' + modelConfig.modelEntryId;
  await admin.call('POST', model + '/disable');
  try {
    expect(defaultsSchema.parse((await engineer.call('GET', url)).body).problems).toMatchObject([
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
  const base = (await versions())[0];
  if (!base) throw new Error('Missing baseline');
  const model = '/api/model-entries/' + base.modelEntryId;
  const version = async () =>
    z
      .object({
        currentVersion: z.object({ id: z.string(), content: z.record(z.string(), z.unknown()) }),
      })
      .parse((await admin.call('GET', model)).body).currentVersion;
  const original = await version();
  const set = async (content: unknown) => {
    expect(
      (
        await admin.call('POST', model + '/versions', {
          baseVersionId: (await version()).id,
          content,
          reason: 'Plan prices',
        })
      ).status,
    ).toBe(201);
  };
  try {
    await set({
      ...original.content,
      inputPricePerMillion: 0.3,
      outputPricePerMillion: 1.2,
      priceDate: '2026-12-01',
    });
    const address = await makeDraft(engineer, project, small);
    const { plan, estimate, name } = await readExperiment(engineer, address);
    expect(plan.prices[base.modelEntryId]).toEqual({
      catalog: true,
      inputUsdPerMillion: 0.3,
      outputUsdPerMillion: 1.2,
    });
    expect(estimate?.configs[0]?.costUsd).toBeCloseTo(0.027);
    plan.prices[base.modelEntryId] = { inputUsdPerMillion: 2, outputUsdPerMillion: 3 };
    expect((await engineer.call('PUT', address, { plan, name })).status).toBe(200);
    expect((await readExperiment(engineer, address)).estimate?.configs[0]?.costUsd).toBeCloseTo(
      0.13,
    );
  } finally {
    await set(original.content);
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
      (
        await engineer.call(
          'GET',
          path() + '/task-versions/' + (plan.tasks[0]?.taskVersionId ?? ''),
        )
      ).body,
    );
  const target = path() + '/items/task/' + task.taskId;
  expect((await admin.call('POST', target + '/archive')).status).toBe(201);
  try {
    expect((await readExperiment(engineer, address)).review.ready).toBe(false);
    expect((await engineer.call('POST', address + '/start')).status).toBe(409);
  } finally {
    expect((await admin.call('POST', target + '/restore')).status).toBe(201);
  }
  expect((await readExperiment(engineer, address)).review.ready).toBe(true);
});

test('new experiments lock cache rates, preserve full token counts and prefer reported charges', async () => {
  const db = app.get(Database);
  const base = (await versions()).find((v) => v.name === 'House config');
  if (!base) throw new Error('Missing test config');
  const path = '/api/model-entries/' + base.modelEntryId;
  const version = async () =>
    modelSchema.parse((await admin.call('GET', path)).body).currentVersion;
  const original = await version();
  const save = async (content: typeof original.content) => {
    const answer = await admin.call('POST', path + '/versions', {
      baseVersionId: (await version()).id,
      content,
      reason: 'Cache pricing test',
    });
    expect(answer.status).toBe(201);
  };
  try {
    const unpriced = {
      ...original.content,
      realModel: 'sample',
      inputPricePerMillion: null,
      outputPricePerMillion: null,
      cachedInputPricePerMillion: null,
    };
    await save(unpriced);
    const pin = (await version()).id;
    const rates = {
      ...unpriced,
      priceUnpricedPins: true,
      priceDate: '2026-12-30',
      inputPricePerMillion: 0.105,
      cachedInputPricePerMillion: 0.0125,
      outputPricePerMillion: 0.3,
    };
    await save(rates);
    const estimate = path + '/estimate?inputTokens=1000&outputTokens=100&cachedInputTokens=';
    expect((await admin.call('GET', estimate + '600')).body).toEqual({ estimate: 0.0000795 });
    expect((await admin.call('GET', estimate + '1001')).status).toBe(400);
    expect((await registryPrices(db, {}, [pin]))[pin]).toEqual({
      catalog: true,
      inputUsdPerMillion: 0.105,
      cachedInputUsdPerMillion: 0.0125,
      outputUsdPerMillion: 0.3,
    });
    const address = await makeDraft(engineer, project, small);
    const experimentId = address.split('/').at(-1) ?? '';
    expect((await engineer.call('POST', address + '/start', {})).status).toBe(202);
    const trial = await db.trial.findFirstOrThrow({
      where: { run: { experimentId, configVersionId: base.versionId } },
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
    await db.modelCall.create({ data: { ...key, ...describeCall(event) } });
    await save({ ...rates, cachedInputPricePerMillion: 1 });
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
    expect((await traceCost(db, experimentId, trial.runId))?.baselineUsd).toBe(expected);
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
    await save(original.content);
  }
});
