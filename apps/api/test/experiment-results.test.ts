import { modelSchema } from '../src/models/models.schema.js';
import { containsRow } from './contains-row.js';
import { projectBudgetSchema } from '../src/experiments/options.schema.js';
import { dashboardSchema } from '../src/reports/dashboard.schema.js';
import { configVersionSchema } from '../src/configs/config.schema.js';
import { failuresSchema, suggestionsSchema } from '../src/trials/failures.schema.js';
import { crossCheckSchema } from '../src/trials/cross-check.schema.js';
import { setTimeout } from 'node:timers/promises';
import { replayExport } from './replay-export.js';
import type { ComparisonOutcome } from '@goblet/contracts';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { z } from 'zod';
import {
  experimentStateSchema,
  experimentListSchema,
  madeExperimentSchema,
  experimentTrialsSchema,
} from '../src/experiments/experiment.schema.js';
import {
  costAndLatency,
  spendReportSchema,
  exploratoryResultsSchema,
  resultsSchema,
  type Results,
} from '../src/experiments/results.schema.js';
import { makeDraft, readExperiment, type NamedPlan } from './experiment-drafts.js';
import { lastAttempt } from './trial-answers.js';
import { WholePlatform } from './whole-platform.js';

// A repeat can wait for two complete experiments, each with a four-minute deadline.
vi.setConfig({ testTimeout: 600_000 });

let platform: WholePlatform;

beforeAll(async () => {
  platform = await WholePlatform.start();
});

afterAll(async () => {
  try {
    await platform.waitUntilClean();
  } finally {
    await platform.stop();
  }
});

async function start(plan: NamedPlan): Promise<string> {
  const scripted = [...plan.main, ...(plan.other ?? [])].some((name) =>
    ['Harness crash', 'Long wait', 'Short wait'].includes(name),
  );
  const address = await makeDraft(
    platform.admin,
    platform.project,
    scripted ? { ...plan, baseline: 'Script tools', compared: ['Script comparison'] } : plan,
  );
  expect((await platform.admin.call('POST', `${address}/start`, { seed: 7 })).status).toBe(202);
  return address;
}

async function listed(address: string, query = '') {
  const list = address.slice(0, address.lastIndexOf('/'));
  return experimentListSchema
    .parse((await platform.admin.call('GET', list + query)).body)
    .find(({ id }) => address.endsWith(id));
}

async function readResults(address: string): Promise<Results> {
  const { status, body } = await platform.admin.call('GET', `${address}/results`);
  expect(status).toBe(200);
  return resultsSchema.parse(body);
}

async function waitFor<T>(what: string, read: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + 240_000;
  for (;;) {
    const found = await read();
    if (found !== undefined) return found;
    if (Date.now() > deadline) {
      const log = await platform.compose('logs', '--tail', '40', 'orchestrator');
      throw new Error(`Still waiting for ${what}\n${log}`);
    }
    await setTimeout(500);
  }
}

async function waitForResults(address: string) {
  return waitFor('the results', async () => {
    const results = await readResults(address);
    return results.state === 'worked out' ? results : undefined;
  });
}

/** The comparison of the plan's nth compared config. */
function nth(comparisons: ComparisonOutcome[], index: number): ComparisonOutcome {
  const outcome = comparisons[index];
  if (!outcome) throw new Error(`There is no comparison ${String(index)}`);
  return outcome;
}

/** The first model fails them and the second passes them. */
const recall = Array.from(
  { length: 10 },
  (_, index) => `Recall ${String(index + 1).padStart(2, '0')}, second model only`,
);

test('a completed experiment has a verdict for each planned comparison, with awaiting diagnosis counted and left out', async () => {
  // Every trial of Slow check is Failed: awaiting diagnosis.
  const dashboard = '/api/projects/' + platform.project + '/dashboard';
  const load = async () =>
    dashboardSchema.parse((await platform.admin.call('GET', dashboard)).body);
  expect(await load()).toMatchObject({
    runs: [],
    latestVerdicts: [],
    decisionRequired: null,
    baselinePassRate: { value: null },
    costPerTrial: { value: null },
    budgetUsed: { period: new Date().toISOString().slice(0, 7), comparedWith: 'No budget set' },
  });
  const address = await start({
    main: [...recall, 'Slow check'],
    compared: ['Second model', 'Second build'],
    analysis: { minimumDifference: 30 },
  });
  expect(await listed(address)).toMatchObject({ state: 'running', verdicts: [], endedAt: null });
  expect(
    (await platform.admin.call('GET', '/api/activity?action=experiment_started')).body,
  ).toMatchObject({
    entries: containsRow({ action: 'experiment_started' }),
  });
  const item = address.replace('/experiments/', '/items/experiment/');
  expect((await platform.admin.call('POST', item + '/archive')).status).toBe(409);
  const runs = '/api/projects/' + platform.project + '/runs';
  const get = async (path: string) => (await platform.admin.call('GET', path)).body;
  expect(await get(runs)).toMatchObject({
    runs: Array.from({ length: 3 }, () => ({
      state: 'running',
      passRate: null,
      verdict: null,
      byTask: [],
    })),
  });
  expect((await platform.admin.call('POST', address + '/report/publish')).status).toBe(409);
  // Nothing about results is given while it runs.
  expect((await platform.admin.call('GET', `${address}/results`)).body).toEqual({
    state: 'trials not ended',
  });

  const { countedAsFailures, leftOut, awaitingDiagnosis } = await waitForResults(address);
  const { plan, state } = await readExperiment(platform.admin, address);
  const file = await replayExport(await get(address + '/export?format=json'));
  expect(file.countedAsFailures).toEqual(countedAsFailures);
  expect(file.leftOut).toEqual(leftOut);
  expect(file.trials).toHaveLength(33);
  expect(file.configs).toHaveLength(3);
  expect(file.trials.every((t) => t.scores.length === 1)).toBe(true);
  const report = address + '/report';
  expect(await get(report)).toMatchObject({
    state: 'draft',
    n: { mainTasks: 11, trials: 33 },
    comparison: countedAsFailures,
    setup: plan,
    hypothesis: plan.hypothesis,
  });
  expect((await platform.engineer.call('GET', report)).status).toBe(404);
  const chosenTrialIds = experimentTrialsSchema
    .parse(await get(address + '/trials'))
    .slice(0, 2)
    .map((t) => t.id);
  const text = {
    recommendation: 'Use the second model',
    conclusion: 'More tasks passed.',
    notes: 'Check diagnosis.',
    chosenTrialIds,
  };
  expect((await platform.engineer.call('PUT', report, text)).status).toBe(403);
  expect((await platform.admin.call('PUT', report, { ...text, limitations: [] })).status).toBe(400);
  expect((await platform.admin.call('POST', report + '/publish')).status).toBe(409);
  expect((await platform.admin.call('PUT', report, text)).status).toBe(200);
  const first = (await platform.admin.call('POST', report + '/publish')).body;
  const publisher: unknown = expect.any(String);
  expect(first).toMatchObject({
    ...text,
    number: 1,
    state: 'published',
    publishedBy: publisher,
    comparison: countedAsFailures,
  });
  expect((await platform.engineer.call('GET', report)).body).toEqual(first);
  expect(await platform.admin.call('DELETE', item)).toMatchObject({
    status: 409,
    body: { dependents: containsRow({ kind: 'report' }) },
  });
  const parsed = z
    .object({
      resultsByAgent: z.array(z.unknown()),
      chosenTrials: z.array(z.unknown()),
      limitations: z.array(z.object({ code: z.string(), limits: z.boolean() })),
    })
    .parse(first);
  expect(parsed.resultsByAgent).toHaveLength(3);
  expect(parsed.chosenTrials).toHaveLength(2);
  expect(parsed.limitations.slice(0, 6)).toEqual(
    [
      'few_tasks',
      'tasks_not_reviewed',
      'trials_not_scored',
      'earlier_attempts',
      'tasks_used_before',
      'judge_family_under_test',
    ].map((code) => ({ code, limits: code === 'tasks_not_reviewed' })),
  );
  expect(await get(report + '/versions/1?awaiting-diagnosis=left-out')).toMatchObject({
    comparison: leftOut,
  });
  await platform.admin.call('PUT', report, { ...text, notes: 'Updated' });
  expect((await platform.admin.call('POST', report + '/publish')).body).toMatchObject({
    number: 2,
    notes: 'Updated',
  });
  expect(await get(report + '/versions/1')).toEqual(first);
  expect(await get(report)).toMatchObject({ latestVersion: 2 });
  const toAccountId = z
    .object({ account: z.object({ id: z.string() }) })
    .parse((await platform.engineer.call('GET', '/api/session')).body).account.id;
  const share = {
    type: 'report',
    id: address.split('/').at(-1),
    toAccountId,
    message: 'Read the first version',
    'awaiting-diagnosis': 'left-out',
  };
  const shares = '/api/projects/' + platform.project + '/shares';
  expect((await platform.admin.call('POST', shares, { ...share, version: 3 })).status).toBe(404);
  const role = z.object({ id: z.guid() }).parse(
    (
      await platform.admin.call('POST', '/api/roles', {
        name: 'Other reports',
        grants: { 'experiment.view': 'not-own', 'report.edit': 'not-own' },
      })
    ).body,
  );
  const person = '/api/projects/' + platform.project + '/people/' + toAccountId;
  const choose = (on: boolean) =>
    platform.engineer.call('PUT', '/api/account/emails', [{ kind: 'shared_page', on }]);
  try {
    expect((await platform.admin.call('PUT', person, { roles: [role.id] })).status).toBe(204);
    expect((await platform.engineer.call('GET', report)).body).toMatchObject({
      state: 'draft',
      latestVersion: 2,
    });
    expect((await platform.engineer.call('GET', report + '/versions/1')).body).toEqual(first);
    const files =
      '/api/projects/' + platform.project + '/trials/' + (chosenTrialIds[0] ?? '') + '/files';
    expect((await platform.engineer.call('GET', files)).status).toBe(200);
    for (const scope of ['own', 'not-own']) {
      await platform.admin.call('PUT', '/api/roles/' + role.id, {
        name: 'Other reports',
        grants: { 'experiment.view': 'yes', 'report.decide': scope },
      });
      const pending = dashboardSchema.parse(
        (await platform.engineer.call('GET', dashboard)).body,
      ).pendingActions;
      expect(pending.some((a) => a.kind === 'decision')).toBe(scope === 'not-own');
    }
    expect((await choose(false)).status).toBe(200);
    expect((await platform.admin.call('POST', shares, { ...share, version: 1 })).status).toBe(422);
    expect((await choose(true)).status).toBe(200);
    expect((await platform.admin.call('POST', shares, { ...share, version: 1 })).status).toBe(202);
  } finally {
    await choose(true);
    await platform.admin.call('PUT', person, { roles: ['engineer'] });
    await platform.admin.call('DELETE', '/api/roles/' + role.id);
  }

  const budgetPath = '/api/projects/' + platform.project + '/budget';
  await platform.admin.call('PUT', budgetPath, { amountUsd: 50 });
  const view = await load();
  const monthly = projectBudgetSchema.parse(await get(budgetPath));
  await platform.admin.call('PUT', budgetPath, { amountUsd: null });
  expect(view.budgetUsed).toEqual({
    value: monthly.spentUsd,
    period: monthly.month,
    comparedWith: 50,
    unknownPriceCalls: monthly.unknownPriceCalls,
  });
  expect(view.runs.map((r) => r.number)).toEqual([1, 2, 3]);
  const reportAt = report.slice(4) + '/versions/2';
  expect(view.decisionRequired).toMatchObject({ openAt: reportAt, number: 2 });
  expect(view.pendingActions.some((a) => a.kind === 'decision' && a.openAt === reportAt)).toBe(
    true,
  );
  expect(view.runs[0]).toMatchObject({
    role: 'baseline',
    verdict: 'no_verdict',
    openAt: address.slice(4) + '/results',
    whatWasTried: plan.hypothesis,
  });
  const textValue: unknown = expect.any(String);
  expect(view.baselinePassRate).toMatchObject({ value: 0, period: textValue });
  expect(view.costPerTrial.period).toBeTruthy();
  expect(view.byConfigAndAgent).toHaveLength(3);
  expect(view.byConfigAndAgent[0]?.agents.length).toBeGreaterThan(0);
  expect(view.latestVerdicts).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ interval: countedAsFailures.comparisons[0]?.main_tasks?.interval }),
    ]),
  );
  const engineerView = dashboardSchema.parse((await platform.engineer.call('GET', dashboard)).body);
  expect(
    engineerView.pendingActions.some((a) => a.kind === 'decision' || a.kind === 'access_request'),
  ).toBe(false);
  const decisions = report + '/versions/2/decisions';
  for (const decision of ['keep', 'drop', 'more_evidence']) {
    expect(
      (await platform.admin.call('POST', decisions, { decision, reason: 'Costs changed' })).status,
    ).toBe(201);
  }
  expect((await load()).decisionRequired?.openAt).not.toBe(reportAt);
  expect(await platform.admin.call('DELETE', item)).toMatchObject({
    status: 409,
    body: {
      dependents: containsRow({ kind: 'report_decision', openAt: report.slice(4) + '?version=2' }),
    },
  });
  expect((await platform.admin.call('POST', item + '/archive')).status).toBe(201);
  expect((await load()).runs).toHaveLength(0);
  expect((await load()).decisionRequired).toBeNull();
  expect((await platform.admin.call('POST', item + '/restore')).status).toBe(201);
  const historyOfDecisions = ['more_evidence', 'drop', 'keep'].map((decision) => ({
    decision,
    number: 2,
    reason: 'Costs changed',
    name: textValue,
    at: textValue,
  }));
  expect(await get(report + '/versions/2')).toMatchObject({ decisions: historyOfDecisions });
  expect(await get(report + '/versions/1')).toMatchObject({ decisions: [] });
  expect(await get(address + '/export?format=json')).toMatchObject({
    decisions: historyOfDecisions,
  });
  const row = z.object({
    id: z.string(),
    number: z.number(),
    configVersion: z.object({
      versionId: z.string(),
      configId: z.string(),
      modelEntryId: z.string(),
      harnessBuildId: z.string(),
    }),
    taskVersions: z.array(z.object({ taskId: z.string() })),
  });
  const history = z.object({ runs: z.array(row) }).parse(await get(runs));
  const [a, b, c] = history.runs.reverse();
  if (!a || !b || !c) throw new Error('Missing runs');
  expect([a.number, b.number, c.number]).toEqual([1, 2, 3]);
  for (const [key, value] of Object.entries({
    config: a.configVersion.configId,
    'config-version': a.configVersion.versionId,
    model: a.configVersion.modelEntryId,
    harness: a.configVersion.harnessBuildId,
  })) {
    const found = z.object({ runs: z.array(row) }).parse(await get(runs + '?' + key + '=' + value));
    expect(found.runs).toContainEqual(a);
  }
  expect(await get(runs + '/' + b.id)).toMatchObject({
    verdict: 'better',
    passRate: { value: 10 / 11 },
    taskSetVersionId: plan.taskSetVersionId,
    harnessBuild: { id: b.configVersion.harnessBuildId },
  });
  const comparison = runs + '/compare?a=' + a.id + '&b=' + b.id;
  expect(await get(comparison)).toMatchObject({
    planned: true,
    verdict: 'better',
    oneThingChanged: true,
  });
  expect(await get(comparison + '&awaiting-diagnosis=left-out')).toMatchObject({
    verdict: 'no_verdict',
  });
  const movement = z
    .object({ taskChanges: z.array(z.object({ change: z.number() })) })
    .parse(await get(comparison));
  expect(movement.taskChanges.map((t) => t.change)).toEqual([...Array<number>(10).fill(1), 0]);
  expect(await get(runs + '/compare?a=' + b.id + '&b=' + c.id)).toMatchObject({
    planned: false,
    verdict: 'no_verdict',
    oneThingChanged: false,
  });
  const root = '/api/projects/' + platform.project;
  for (const [path, count] of [
    ['tasks/' + (a.taskVersions[0]?.taskId ?? ''), 3],
    ['configs/' + a.configVersion.configId, 1],
  ] as const) {
    const versions = z
      .array(z.object({ runs: z.array(z.object({ runId: z.string() })) }))
      .parse(await get(root + '/' + path + '/versions'));
    expect(versions.flatMap((v) => v.runs)).toHaveLength(count);
  }
  expect(state).toBe('completed');
  expect(await listed(address)).toMatchObject({
    leftOut: false,
    awaitingDiagnosis: 3,
    verdicts: [{ verdict: 'better' }, { verdict: 'same' }],
  });
  expect(await listed(address, '?awaitingDiagnosis=leftOut')).toMatchObject({
    leftOut: true,
    verdicts: [{ verdict: 'no_verdict' }, { verdict: 'no_verdict' }],
  });
  // One trial of each of the three configs.
  expect(awaitingDiagnosis).toBe(3);

  expect(countedAsFailures.method).toEqual({
    test: 'paired_permutation',
    correction: 'holm',
    comparisons: 2,
    resamples: 10_000,
    seed: 7,
  });
  expect(countedAsFailures.comparisons.map(({ config }) => config)).toEqual(
    plan.compared.map(({ configVersionId }) => configVersionId),
  );
  // The differences are +1 ten times and 0 once: only the arrangements with all ten signs alike are
  // as far from zero, 2 x 2 of 2^11, so p = 4 / 2048. Holm doubles the smaller of two.
  const better = nth(countedAsFailures.comparisons, 0);
  expect(better).toMatchObject({ verdict: 'better', stopped_by: [] });
  expect(better.main_tasks).toMatchObject({
    tasks: 11,
    baseline_pass_rate: 0,
    failed_trials: { baseline: { failed: 11, scored: 11 }, config: { failed: 1, scored: 11 } },
    interval: { level: 0.975 },
  });
  expect(better.main_tasks?.config_pass_rate).toBeCloseTo(10 / 11);
  expect(better.main_tasks?.points).toBeCloseTo(1000 / 11);
  expect(better.main_tasks?.p_value).toBeCloseTo(4 / 2048);
  expect(better.main_tasks?.corrected_p_value).toBeCloseTo(8 / 2048);
  // Both builds fail every task, so the interval is 3 / 11 = 27.3 points: inside the 30 planned.
  const same = nth(countedAsFailures.comparisons, 1);
  expect(same).toMatchObject({ verdict: 'same', main_tasks: { points: 0, p_value: 1 } });
  expect(same.main_tasks?.interval.high).toBeCloseTo(3 / 11);

  // Without Slow check there are ten tasks, and 1 of the 11 trials of each config is missing: 9.1%,
  // over the default maximum of 5%.
  expect(leftOut.method).toEqual(countedAsFailures.method);
  expect(nth(leftOut.comparisons, 0)).toMatchObject({
    verdict: 'no_verdict',
    stopped_by: [
      { rule: 'too_many_unscored', config: plan.baselineId, unscored: 1, trials: 11 },
      { rule: 'too_many_unscored', config: plan.compared[0]?.configVersionId, maximum: 0.05 },
    ],
    main_tasks: { tasks: 10, baseline_pass_rate: 0, config_pass_rate: 1 },
  });

  // The two compared configs were never planned against each other. Even a gap this
  // large gets no verdict, and asking for it changes nothing about the stored results.
  const [one, two] = plan.compared;
  if (!one || !two || !plan.baselineId) throw new Error('Missing configs');
  const explore = (base: string, config: string) =>
    platform.admin.call(
      'GET',
      `${address}/results/exploratory?baselineId=${base}&configVersionId=${config}`,
    );
  const pair = await explore(one.configVersionId, two.configVersionId);
  expect(pair.status).toBe(200);
  const figures = exploratoryResultsSchema.parse(pair.body);
  expect(figures).toMatchObject({
    exploratory: true,
    baselineId: one.configVersionId,
    comparison: { configVersionId: two.configVersionId, differences: ['harnessVersion', 'model'] },
    awaitingDiagnosis: 2,
    countedAsFailures: {
      method: { seed: 7, comparisons: 0 },
      comparisons: [
        {
          verdict: 'no_verdict',
          stopped_by: [{ rule: 'not_planned' }],
          main_tasks: {
            tasks: 11,
            baseline_pass_rate: 10 / 11,
            config_pass_rate: 0,
            interval: { level: 0.95 },
            corrected_p_value: null,
          },
        },
      ],
    },
    leftOut: {
      comparisons: [
        {
          verdict: 'no_verdict',
          main_tasks: { tasks: 10, baseline_pass_rate: 1, config_pass_rate: 0, points: -100 },
        },
      ],
    },
  });
  expect(figures.leftOut.comparisons[0]?.tasks.map((task) => task.difference)).toEqual(
    Array(10).fill(-1),
  );
  expect(await explore(one.configVersionId, two.configVersionId)).toEqual(pair);
  expect((await explore(plan.baselineId, plan.baselineId)).status).toBe(400);
  expect((await explore(one.configVersionId, one.configVersionId)).status).toBe(400);
  expect((await explore(two.configVersionId, plan.baselineId)).status).toBe(400);
  const another = await makeDraft(platform.admin, platform.project, {
    main: ['Slow check'],
    baseline: 'Second model and build',
  });
  const outside = await readExperiment(platform.admin, another);
  expect((await explore(one.configVersionId, outside.plan.baselineId ?? '')).status).toBe(400);

  // What was stored is what is read, each time.
  expect(await waitForResults(address)).toMatchObject({
    state: 'worked out',
    revised: null,
    taskSetVersionId: plan.taskSetVersionId,
    taskSetName: 'Project tasks',
    taskSetNumber: anyNumberValue,
    incompleteReviewIds: [],
    awaitingDiagnosis,
    countedAsFailures,
    leftOut,
  });
});

test('a config that passes less is worse, and one that passes the same is inconclusive', async () => {
  const address = await start({
    baseline: 'Second model',
    compared: ['House config', 'Second model and build'],
    main: recall,
    other: ['Priced calls'],
    analysis: { confidenceLevel: 90 },
  });

  const { countedAsFailures, leftOut, awaitingDiagnosis } = await waitForResults(address);
  // All ten differ by -1, so p = 2 / 1024, and Holm doubles it.
  const worse = nth(countedAsFailures.comparisons, 0);
  expect(worse).toMatchObject({
    verdict: 'worse',
    main_tasks: {
      tasks: 10,
      baseline_pass_rate: 1,
      config_pass_rate: 0,
      points: -100,
      failed_trials: { baseline: { failed: 0 }, config: { failed: 10 } },
      interval: { level: 0.95 },
      p_value: 2 / 1024,
      corrected_p_value: 4 / 1024,
    },
    other_tasks: { tasks: 1, difference: 0 },
  });
  // No task differs, so up to 3 / 10 could be hidden. No minimum difference was set: never Same.
  expect(nth(countedAsFailures.comparisons, 1)).toMatchObject({
    verdict: 'inconclusive',
    main_tasks: { interval: { level: 0.9, low: -0.3, high: 0.3 }, largest_hidden_gap: 0.3 },
  });
  const draft = z
    .object({
      findings: z.array(z.object({ words: z.string() })),
      overrides: z.array(z.object({ setting: z.string(), default: z.string() })),
      limitations: z.array(z.object({ code: z.string(), limits: z.boolean() })),
    })
    .parse((await platform.admin.call('GET', address + '/report')).body);
  expect(draft.findings[1]?.words).toContain('more independent main tasks');
  expect(draft.overrides).toContainEqual({ setting: 'confidenceLevel', default: '95%' });
  for (const code of ['earlier_attempts', 'tasks_used_before', 'looser_analysis'])
    expect(draft.limitations).toContainEqual({ code, limits: true });
  // No trial awaits a diagnosis, so there is nothing to leave out.
  expect(awaitingDiagnosis).toBe(0);
  expect(leftOut).toEqual(countedAsFailures);
  const { admin } = platform;
  const first = await readExperiment(admin, address);
  const answer = await admin.call('POST', address + '/follow-up', { gapPoints: 5 });
  const next = z.object({ id: z.string(), missingTasks: z.number().positive() }).parse(answer.body);
  const followUp = await readExperiment(admin, address.replace(first.id, next.id));
  expect(followUp).toMatchObject({
    state: 'draft',
    follows: { id: first.id },
    earlierExperiments: [
      { id: first.id, verdicts: [{ verdict: 'worse' }, { verdict: 'inconclusive' }] },
    ],
    plan: {
      hypothesis: first.plan.hypothesis,
      baselineId: first.plan.baselineId,
      tasks: first.plan.tasks,
      compared: first.plan.compared,
    },
  });
  expect(followUp.plan.sampleSize?.request.trials).toBe(followUp.plan.trialsPerTask.main);
  expect(followUp.plan.sampleSize?.request.expected_pass_rate).toBe(0.95);
  const followUpReport = await admin.call('GET', address.replace(first.id, next.id) + '/report');
  expect(followUpReport.body).toMatchObject({ earlierExperiments: followUp.earlierExperiments });
  expect(
    z
      .object({ limitations: z.array(z.object({ code: z.string(), count: z.number() })) })
      .parse(followUpReport.body).limitations,
  ).toContainEqual({ code: 'earlier_attempts', count: 1 });
  expect((await admin.call('POST', address + '/start')).status).toBe(409);
  expect((await readExperiment(admin, address)).lock).toEqual(first.lock);
});

test('a follow-up looks for the gap on the side where it was observed', async () => {
  const address = await start({
    baseline: 'Second model',
    compared: ['House config'],
    main: [
      // The first four only the baseline passes, the last neither.
      ...recall.slice(0, 4),
      'Recall 11, both models',
      'Recall 12, both models',
      // Leave Order total unused until the saved-reply count is checked.
      'Report 01, both models',
      'Priced calls',
      'Missing price',
      'Wrong answer',
    ],
  });
  const { countedAsFailures } = await waitForResults(address);
  expect(nth(countedAsFailures.comparisons, 0)).toMatchObject({
    verdict: 'inconclusive',
    main_tasks: { baseline_pass_rate: 0.9, config_pass_rate: 0.5 },
  });
  const { admin } = platform;
  const answer = await admin.call('POST', address + '/follow-up', { gapPoints: 5 });
  const next = z.object({ id: z.string() }).parse(answer.body);
  const { id } = await readExperiment(admin, address);
  const { plan } = await readExperiment(admin, address.replace(id, next.id));
  expect(plan.sampleSize?.request.expected_pass_rate).toBeCloseTo(0.85);
});

test('without the grading service an experiment still completes, and gets its verdict when it is back', async () => {
  // Neither task is graded: a crash and a refusal have their result without it.
  const address = await start({ main: ['Harness crash'], other: ['Model refusal'] });
  await platform.compose('stop', 'grading');
  await waitFor('completion', async () => {
    const { state } = await readExperiment(platform.admin, address);
    return state === 'completed' || undefined;
  });
  // For longer than a call to it takes to fail.
  await setTimeout(3_000);
  expect(await readResults(address)).toEqual({ state: 'being worked out' });

  await platform.compose('start', 'grading');
  const { countedAsFailures } = await waitForResults(address);
  expect(nth(countedAsFailures.comparisons, 0)).toMatchObject({
    verdict: 'no_verdict',
    stopped_by: [{ rule: 'too_few_main_tasks', main_tasks: 1, needed: 10 }],
  });
});

test('what a trial cost and took comes from its last attempt, without its wait on a rate limit', async () => {
  const address = await start({ main: ['Priced calls'], other: ['Rate limit'] });
  const { countedAsFailures } = await waitForResults(address);
  const { body } = await platform.admin.call('GET', `${address}/trials`);
  const trials = await Promise.all(
    experimentTrialsSchema.parse(body).map(({ id }) => platform.readTrial(id)),
  );
  const { plan } = await readExperiment(platform.admin, address);
  const ofBaseline = trials.filter(({ config }) => config.versionId === plan.baselineId);
  const waited = ofBaseline.map((trial) =>
    lastAttempt(trial).trace.reduce(
      (total, event) => total + z.number().catch(0).parse(event['rate_limit_wait_ms']),
      0,
    ),
  );
  expect(Math.max(...waited)).toBeGreaterThan(5_000);

  expect(await listed(address)).toMatchObject({
    mainTasks: 1,
    verdicts: [{ verdict: 'no_verdict', mainTasks: 1 }],
  });
  const figures = countedAsFailures.configs[0]?.figures;
  // The canned model reports 1,020 and 1,110 tokens for the two calls of the one, 1,010 for the other.
  expect(figures?.tokens_per_trial).toMatchObject({ state: 'known', value: (2_130 + 1_010) / 2 });
  // The median of two is their mean, and the wait alone is longer than that.
  expect(figures?.median_duration_ms).toMatchObject({ state: 'known' });
  if (figures?.median_duration_ms.state !== 'known') return;
  expect(figures.median_duration_ms.value).toBeGreaterThan(0);
  expect(figures.median_duration_ms.value).toBeLessThan(Math.max(...waited) / 2);
});

test('the twelve main tasks of one agent have a planned verdict beside the grid of both agents', async () => {
  const address = await makeDraft(platform.admin, platform.project, {
    main: [...recall, 'Recall 11, both models', 'Recall 12, both models'],
    other: ['Report 12, neither model'],
  });
  const { plan, name } = await readExperiment(platform.admin, address);
  const [shop, code] = plan.agentIds;
  const compared = plan.compared.map((one) => ({ ...one, verdictAgentIds: [shop] }));
  expect(
    (await platform.admin.call('PUT', address, { name, plan: { ...plan, compared } })).status,
  ).toBe(200);
  expect((await platform.admin.call('POST', `${address}/start`, { seed: 7 })).status).toBe(202);

  const { countedAsFailures: results } = await waitForResults(address);
  // Ten +1s and two ties, both overall and on Shop. Holm counts the two tests.
  expect(results.method.comparisons).toBe(2);
  expect(results.comparisons[0]).toMatchObject({
    verdict: 'better',
    main_tasks: { corrected_p_value: 4 / 1024 },
    groups: [
      {
        grouping: 'agent',
        group: shop,
        verdict: 'better',
        main_tasks: { tasks: 12, corrected_p_value: 4 / 1024 },
      },
      {
        grouping: 'agent',
        group: code,
        verdict: 'no_verdict',
        stopped_by: [{ rule: 'too_few_main_tasks', main_tasks: 0 }, { rule: 'not_planned' }],
      },
    ],
  });
  const [baseline, config] = results.configs;
  expect(baseline?.groups).toMatchObject([
    { group: shop, pass_rate: { value: 2 / 12 }, changes: null },
    { group: code, pass_rate: { value: 0 }, changes: null },
  ]);
  expect(config).toMatchObject({
    pass_rate: { value: 12 / 13, interval: { level: 0.95 } },
    groups: [
      {
        group: shop,
        pass_rate: { value: 1, interval: { level: 0.95 } },
        main_pass_rate: { value: 1 },
        other_pass_rate: { state: 'missing' },
        changes: { pass_rate: 1 - 2 / 12, main_pass_rate: 1 - 2 / 12, other_pass_rate: null },
        figures: { median_duration_ms: { state: 'known' }, tokens_per_trial: { state: 'known' } },
      },
      {
        group: code,
        pass_rate: { value: 0 },
        other_pass_rate: { value: 0 },
        changes: { pass_rate: 0 },
      },
    ],
  });
  expect(results.variations).toEqual([
    {
      grouping: 'agent',
      config: compared[0]?.configVersionId,
      highest: { group: shop, pass_rate: 1 },
      lowest: { group: code, pass_rate: 0 },
      difference: 1,
    },
  ]);
});

test('the grid uses the grouping locked in the plan and leaves unknown costs and missing rates empty', async () => {
  for (const groupBy of ['measure', 'grader', 'off'] as const) {
    // All tasks use the same check type. Slow check has two checks of that type.
    const address = await start({
      main: ['Missing price', 'Slow check'],
      other: ['Recall 11, both models'],
      analysis: { groupBy },
    });
    const { countedAsFailures, leftOut } = await waitForResults(address);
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
  }
});

// The cancellation route and state arrive with the run controls (#33).
test.runIf(experimentStateSchema.options.some((state: string) => state === 'cancelled'))(
  'cancelling the experiment stops the verdict in both forms even when no trial ended',
  async () => {
    await platform.compose('pause', 'orchestrator');
    let address: string;
    try {
      address = await start({ main: ['Recall 01, second model only'] });
      await platform.admin.call('POST', address + '/pause');
      const runs = '/api/projects/' + platform.project + '/runs';
      expect(
        z
          .object({ runs: z.array(z.unknown()) })
          .parse((await platform.admin.call('GET', runs)).body).runs[0],
      ).toMatchObject({ state: 'paused', passRate: null, verdict: null });
      expect((await platform.admin.call('POST', `${address}/cancel`)).status).toBe(200);
    } finally {
      await platform.compose('unpause', 'orchestrator');
    }
    const { countedAsFailures, leftOut } = await waitForResults(address);
    expect(
      z
        .object({ runs: z.array(z.unknown()) })
        .parse(
          (await platform.admin.call('GET', '/api/projects/' + platform.project + '/runs')).body,
        ).runs[0],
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
  },
);
const anyNumberValue: unknown = expect.any(Number);

test('the five figures use the stored form, with agent costs at the locked prices and retries separate', async () => {
  const address = await makeDraft(platform.admin, platform.project, {
    main: ['Missing price'],
    other: ['Slow check', 'Stop from inside'],
    baseline: 'Script tools',
    compared: ['Script comparison'],
    execution: { platformFaultRetries: 1 },
  });
  const { plan, name, estimate } = await readExperiment(platform.admin, address);
  const prices = Object.fromEntries(
    (estimate?.configs ?? []).map(({ modelEntryId }) => [
      modelEntryId,
      { inputUsdPerMillion: 1, outputUsdPerMillion: 1 },
    ]),
  );
  expect(
    (await platform.admin.call('PUT', address, { name, plan: { ...plan, prices } })).status,
  ).toBe(200);
  expect((await platform.admin.call('POST', address + '/start')).status).toBe(202);
  const locked = await readExperiment(platform.admin, address);
  const results = await waitForResults(address);
  for (const form of ['countedAsFailures', 'leftOut'] as const) {
    const rows = costAndLatency(results, form);
    expect(rows).toHaveLength(2);
    for (const [index, row] of rows.entries()) {
      const stored = results[form].configs[index];
      expect(row).toEqual({
        configVersionId: stored?.config,
        passRate: stored?.pass_rate,
        ...stored?.figures,
      });
      for (const figure of [
        row.passRate,
        row.cost_per_trial_usd,
        row.cost_per_passed_task_usd,
        row.median_duration_ms,
        row.tokens_per_trial,
      ]) {
        expect(figure).toMatchObject({ state: 'known', interval: { level: 0.95 } });
      }
      expect(row.passRate).toMatchObject({ value: form === 'leftOut' ? 1 : 0.5 });
      // Missing price reports $0.10 then 1,110 unpriced tokens. Slow check adds a failed trial.
      if (form === 'leftOut')
        expect(row.cost_per_passed_task_usd).toMatchObject({ value: 0.10111 });
      else if (row.cost_per_passed_task_usd.state === 'known')
        expect(row.cost_per_passed_task_usd.value).toBeGreaterThan(0.10111);
    }
  }
  // Each trial's own page has the same prices, for the trial and for each of its attempts.
  const trials = experimentTrialsSchema.parse(
    (await platform.admin.call('GET', address + '/trials')).body,
  );
  const ofTask = async (name: string) =>
    platform.readTrial(trials.find(({ taskName }) => taskName === name)?.id ?? '');
  expect(await ofTask('Missing price')).toMatchObject({
    totals: { costUsd: 0.10111 },
    attempts: [{ totals: { costUsd: 0.10111 } }],
  });
  expect(await ofTask('Stop from inside')).toMatchObject({
    totals: { costUsd: 0.00206 },
    attempts: [{ totals: { costUsd: 0.00103 } }, { totals: { costUsd: 0.00103 } }],
  });
  const report = spendReportSchema.parse(
    (await platform.admin.call('GET', address + '/results/spend')).body,
  );
  const entry = await listed(address);
  expect(entry?.costUsd).toBe(report.total.actualUsd);
  expect(entry?.endedAt).toBeTruthy();
  expect(report.estimate).toEqual(locked.estimate);
  expect(report.estimate?.configs[0]?.formula).toContain('/ 1000000');
  // Stop from inside has one earlier attempt of 1,030 tokens on each config.
  expect(report).toMatchObject({
    agentCostOnly: true,
    agents: { estimatedUsd: locked.estimate?.costUsd },
    retries: { estimated: 'Not estimated', actualUsd: 0.00206 },
    total: { incomplete: false },
    none: ['Judge', 'Pilot runs', 'Model tests', 'Web drafts', 'Chats', 'API calls'],
  });
  expect(report.total.actualUsd).toEqual(
    (await readExperiment(platform.admin, address)).budget?.costUsd,
  );
  expect((report.agents.actualUsd ?? NaN) + 0.00206).toBeCloseTo(report.total.actualUsd ?? NaN, 10);
});

test('missing rates, no passed trial and an incomplete spend have distinct answers', async () => {
  const address = await start({ main: ['Slow check'] });
  const results = await waitForResults(address);
  expect(costAndLatency(results, 'leftOut')[0]?.passRate).toEqual({
    state: 'missing',
    reason: 'no_task_mostly_scored',
  });
  expect(costAndLatency(results, 'countedAsFailures')[0]?.cost_per_passed_task_usd).toEqual({
    state: 'missing',
    reason: 'no_passed_trial',
  });
  const history = z
    .object({ runs: z.array(z.object({ id: z.guid(), experiment: z.object({ id: z.guid() }) })) })
    .parse((await platform.admin.call('GET', '/api/projects/' + platform.project + '/runs')).body);
  const [a, b] = history.runs.filter((r) => address.endsWith(r.experiment.id));
  if (!a || !b) throw new Error('Expected a comparison');
  const pair = await platform.admin.call(
    'GET',
    '/api/projects/' +
      platform.project +
      '/runs/compare?a=' +
      a.id +
      '&b=' +
      b.id +
      '&awaiting-diagnosis=left-out',
  );
  expect(pair.body).toMatchObject({
    a: { passRate: null },
    b: { passRate: null },
    taskChanges: [],
    leftOutTasks: [{ name: 'Slow check', why: 'No scored trial in one or more runs.' }],
  });
  expect(
    (await platform.admin.call('GET', address + '/report?awaiting-diagnosis=left-out')).body,
  ).toMatchObject({ limitations: containsRow({ code: 'few_tasks', count: 0, limits: true }) });
  const unknown = await start({ main: ['Missing price'] });
  await waitForResults(unknown);
  const runs = z
    .object({ runs: z.array(z.object({ id: z.string() })) })
    .parse((await platform.admin.call('GET', '/api/projects/' + platform.project + '/runs')).body);
  expect(
    (
      await platform.admin.call(
        'GET',
        '/api/projects/' + platform.project + '/runs/' + (runs.runs[0]?.id ?? ''),
      )
    ).body,
  ).toMatchObject({ costPerTrial: null });
  const report = z
    .object({
      findings: z.array(z.object({ words: z.string() })),
      limitations: z.array(z.object({ code: z.string(), limits: z.boolean() })),
    })
    .parse((await platform.admin.call('GET', unknown + '/report')).body);
  expect(report.findings[0]?.words).toContain('No verdict');
  expect(report.limitations).toContainEqual({ code: 'few_tasks', limits: true });
  expect(await listed(unknown)).toMatchObject({ costUsd: null });
  const row = costAndLatency(await waitForResults(unknown), 'countedAsFailures')[0];
  for (const figure of [row?.cost_per_trial_usd, row?.cost_per_passed_task_usd])
    expect(figure).toEqual({ state: 'missing', reason: 'unknown' });
  expect((await platform.admin.call('GET', unknown + '/results/spend')).body).toMatchObject({
    agents: { actualUsd: null },
    total: { actualUsd: null, incomplete: true },
  });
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

async function acceptCheck(root: string, id: string) {
  const version = root + 'task-versions/' + id;
  expect((await platform.admin.call('POST', version + '/validation')).status).toBe(201);
  await waitFor('validation', async () => {
    const { state } = z
      .object({ state: z.string() })
      .parse((await platform.admin.call('GET', version + '/validation')).body);
    if (state === 'failed') throw new Error('Reference did not validate.');
    return state === 'passed' ? true : undefined;
  });
  expect((await platform.admin.call('POST', version + '/ready')).status).toBe(201);
}

test('review counts saved replies and saving leaves trial scores, results and recorded verdicts intact', async () => {
  const address = await makeDraft(
    platform.admin,
    platform.project,
    { main: ['Order total'] },
    '=Sum, "total"\nsecond line',
  );
  expect((await platform.admin.call('POST', address + '/start', { seed: 7 })).status).toBe(202);
  const results = await waitForResults(address);
  const root = '/api/projects/' + platform.project + '/';
  const read = async (path: string) => (await platform.admin.call('GET', path)).body;
  const csv = z.string().parse(await read(address + '/export?format=csv'));
  expect(csv.split(`"'=Sum, ""total""\nsecond line",`)).toHaveLength(3);
  expect(csv).not.toContain('"=Sum');
  const trials = experimentTrialsSchema.parse(await read(address + '/trials'));
  for (const trial of trials) expect(csv).toContain(trial.id);
  expect(csv).toContain('configVersionId');
  expect(csv).toContain('judgeCostUsd');
  expect(csv).toContain('scores');
  const evidence = () => Promise.all(trials.map(({ id }) => platform.readTrial(id)));
  const before = await evidence();
  const { plan } = await readExperiment(platform.admin, address);
  const fromVersionId = plan.tasks[0]?.taskVersionId;
  const compared = plan.compared[0]?.configVersionId;
  if (!compared || !fromVersionId) throw new Error('Missing versions');
  const config = z
    .object({ configId: z.string() })
    .parse(await read(root + 'config-versions/' + compared));
  for (const [choice, form] of [
    ['left-out', results.leftOut],
    ['counted-as-failures', results.countedAsFailures],
  ] as const) {
    const versions = z
      .array(
        z.object({
          versionId: z.string(),
          runs: z.array(
            z.object({ experiment: z.object({ id: z.string() }), verdict: z.string().nullable() }),
          ),
        }),
      )
      .parse(
        await read(root + 'configs/' + config.configId + '/versions?awaiting-diagnosis=' + choice),
      );
    expect(
      versions
        .find((v) => v.versionId === compared)
        ?.runs.find((r) => address.endsWith(r.experiment.id))?.verdict,
    ).toBe(nth(form.comparisons, 0).verdict);
  }
  for (const kind of ['model_entry', 'harness_build']) {
    const trail = z
      .object({
        entries: z.array(
          z.object({ usedBy: z.object({ runs: z.array(z.object({ experimentId: z.string() })) }) }),
        ),
      })
      .parse(await read(root + 'trail?kind=' + kind));
    expect(
      trail.entries.some((e) => e.usedBy.runs.some((r) => address.endsWith(r.experimentId))),
    ).toBe(true);
  }
  const history = z
    .object({
      runs: z.array(z.object({ id: z.string(), experiment: z.object({ id: z.string() }) })),
    })
    .parse(await read(root + 'runs?config-version=' + compared));
  const run = history.runs.find((r) => address.endsWith(r.experiment.id));
  if (!run) throw new Error('No run');
  const detail = root + 'runs/' + run.id;
  const original = await read(detail);
  const version = configVersionSchema.parse(await read(root + 'config-versions/' + compared));
  expect(
    (
      await platform.admin.call('POST', root + 'configs/' + config.configId + '/versions', {
        configVersionId: compared,
        harnessBuildId: version.harnessBuildId,
        modelEntryId: version.modelEntryId,
        settings: { ...version.settings, stepBudget: version.settings.stepBudget + 1 },
        reason: 'More steps',
      })
    ).status,
  ).toBe(201);
  const draft = z
    .object({ id: z.string(), content: z.record(z.string(), z.json()) })
    .parse(
      (await platform.admin.call('POST', root + 'drafts', { kind: 'task', fromVersionId })).body,
    );
  const path = root + 'drafts/' + draft.id;
  const scoring = {
    ...draft.content,
    checks: [{ name: 'Total', type: 'final_answer_matches', pattern: '^42$' }],
  };
  await platform.admin.call('PUT', path, scoring);
  expect(await read(path + '/review')).toMatchObject({
    effect: { kind: 'rescore', savedReplies: trials.length, free: true },
  });
  // A check-only edit is free. The old task also needs a reference solution to pass validation.
  await platform.admin.call('PUT', path, { ...scoring, answer: { finalAnswer: '42' } });
  const saved = await platform.admin.call('POST', path + '/save', {
    seenVersionId: fromVersionId,
    reason: 'Require the number alone',
  });
  expect(saved.status).toBe(201);
  expect(original).toMatchObject({ passRate: { value: 1 } });
  expect(await read(detail + '?scoring=current')).toMatchObject({ passRate: { value: 1 } });
  await acceptCheck(root, z.object({ versionId: z.guid() }).parse(saved.body).versionId);
  expect(await read(detail + '?scoring=current')).toMatchObject({ passRate: { value: 0 } });
  expect(await read(detail + '?scoring=original')).toEqual(original);
  expect(await evidence()).toEqual(before);
  expect(await readResults(address)).toEqual(results);
});

test('drill-down, labels and corrections use the same failures, preserving recorded results', async () => {
  const { admin, engineer, project } = platform;
  const address = await start({ main: ['Recall 01, second model only'], other: ['Slow check'] });
  const original = await waitForResults(address);
  const { plan } = await readExperiment(admin, address);
  const list = async (q: string) =>
    experimentTrialsSchema.parse((await admin.call('GET', address + '/trials?' + q)).body);
  const pending = await list('awaiting-diagnosis=only');
  expect(pending).toHaveLength(2);
  expect(await list('awaiting-diagnosis=left-out&counts-as=not-scored')).toHaveLength(2);
  expect(await list('counts-as=failed&main=true')).toHaveLength(1);
  expect(await list('counts-as=passed')).toHaveLength(1);
  const trial = pending[0];
  if (!trial) throw new Error('Missing slow check');
  const filter =
    'config=' +
    trial.configVersionId +
    '&task=' +
    trial.taskVersionId +
    '&agent=' +
    String(trial.agentId) +
    '&main=false&counts-as=failed&category=unknown';
  expect(await list(filter)).toEqual([trial]);
  const root = '/api/projects/' + project;
  const path = root + '/trials/' + trial.id;
  for (const category of ['wrong_tool', 'loop'])
    expect((await engineer.call('PUT', path + '/category', { category })).status).toBe(200);
  const labelled = await platform.readTrial(trial.id);
  expect(labelled.category).toBe('loop');
  expect(labelled.labels.map((l) => l.category)).toEqual(['loop', 'wrong_tool', 'unknown']);
  const failures = async () =>
    failuresSchema.parse((await admin.call('GET', address + '/failures')).body);
  const diff = trial.configVersionId === plan.baselineId ? -1 : 1;
  expect((await failures()).rows.find((r) => r.category === 'loop')?.counts[1]?.change).toBe(diff);
  expect(await list(filter)).toHaveLength(0);
  for (const cause of ['model', 'config', 'harness', 'platform', 'task']) {
    expect(
      (await engineer.call('POST', path + '/diagnoses', { cause, note: 'Evidence for ' + cause }))
        .status,
    ).toBe(201);
    const read = await platform.readTrial(trial.id);
    expect(read.attempts[0]?.ending).toBe('failed_awaiting_diagnosis');
    expect(read.effectiveResult).toBe(
      cause === 'task' || cause === 'platform'
        ? 'not_scored_' + cause + '_fault'
        : 'failed_diagnosed',
    );
  }
  const trail = await admin.call('GET', root + '/trail?kind=diagnosis&itemId=' + trial.id);
  expect(trail.body).toMatchObject({ total: 5 });
  expect(JSON.stringify(trail.body)).toContain('"before":"platform"');
  expect(JSON.stringify(trail.body)).toContain('"after":"task"');
  const current = await waitFor('revised results', async () => {
    const r = await readResults(address);
    return r.state === 'worked out' && r.revised?.why === 'Evidence for task' ? r : undefined;
  });
  expect(current.countedAsFailures).toEqual(original.countedAsFailures);
  expect(current.revised?.awaitingDiagnosis).toBe(1);
  expect((await admin.call('GET', path + '?scoring=recorded')).body).toMatchObject({
    result: 'failed_awaiting_diagnosis',
    diagnoses: [],
  });
  expect((await admin.call('GET', path + '?scoring=current&scoreVersion=1')).body).toMatchObject({
    result: 'not_scored_task_fault',
  });
  const exported = (await admin.call('GET', address + '/export?format=json')).body;
  const snapshot = z
    .object({
      scoreVersion: z.literal(1),
      trials: z.array(z.object({ id: z.string(), result: z.string(), compared: z.unknown() })),
    })
    .parse(exported);
  expect(snapshot.trials.find((t) => t.id === trial.id)).toMatchObject({
    result: 'not_scored_task_fault',
    compared: { result: 'not_scored' },
  });
  expect(exported).toMatchObject({
    recorded: { countedAsFailures: original.countedAsFailures },
    countedAsFailures: current.revised?.countedAsFailures,
    leftOut: current.revised?.leftOut,
  });
  await replayExport(exported);
  const run = z
    .object({ runs: z.array(z.object({ number: z.number(), id: z.string() })) })
    .parse((await admin.call('GET', root + '/runs?config-version=' + trial.configVersionId)).body)
    .runs.find((r) => r.number === trial.runNumber);
  if (!run) throw new Error('Missing diagnosed run');
  const detail = root + '/runs/' + run.id;
  for (const scoring of ['current', 'original']) {
    const row = z
      .object({ byTask: z.array(z.object({ taskId: z.string(), passRate: z.unknown() })) })
      .parse((await admin.call('GET', detail + '?scoring=' + scoring)).body);
    const rate = row.byTask.find((t) => t.taskId === trial.taskId)?.passRate;
    if (scoring === 'original') expect(rate).toMatchObject({ value: 0 });
    else expect(rate).toBeNull();
  }
  expect(current.revised?.countedAsFailures.method.seed).toBe(7);
  expect(await list('counts-as=not-scored')).toHaveLength(1);
  expect(await list('scoring=recorded&awaiting-diagnosis=only')).toHaveLength(2);
  expect((await failures()).rows.find((r) => r.category === 'loop')?.counts[1]?.change).toBe(0);
});

test('only a person can cross-check a failure after its estimate, with no effect on the experiment', async () => {
  const { admin, project } = platform;
  const address = await start({ main: ['Recall 01, second model only'] });
  const before = await waitForResults(address);
  const read = async (path: string) => (await admin.call('GET', path)).body;
  const trials = experimentTrialsSchema.parse(await read(address + '/trials'));
  const failed = trials.find((t) => t.countsAs === 'failed'),
    passed = trials.find((t) => t.countsAs === 'passed');
  if (!failed || !passed) throw new Error('Missing pair');
  expect(
    await read(
      address +
        '/tasks/' +
        failed.taskVersionId +
        '/trial-pair?configVersionId=' +
        passed.configVersionId,
    ),
  ).toEqual({ left: failed.id, right: passed.id });
  const comparison = await read(
    '/api/projects/' + project + '/trial-comparison?left=' + failed.id + '&right=' + passed.id,
  );
  const expectedSteps: unknown = expect.arrayContaining([expect.objectContaining({ same: false })]);
  expect(comparison).toMatchObject({
    // The harness's instructions name the model, which is no difference in what the agent did.
    firstDifference: { session: 1, step: 1 },
    steps: expectedSteps,
    files: { left: { files: [] }, right: { files: [] } },
  });
  const trial = await platform.readTrial(failed.id);
  expect(trial.crossChecks).toEqual([]);
  const spend = await read(address + '/results/spend');
  const path = (id: string) => '/api/projects/' + project + '/trials/' + id + '/cross-checks';
  const choice = { configVersionIds: [passed.configVersionId], trialsPerConfig: 1 };
  const input = { ...choice, hypothesis: 'Another model may pass' };
  expect((await admin.call('POST', path(passed.id) + '/estimate', choice)).status).toBe(409);
  expect((await admin.call('POST', path(failed.id), input)).status).toBe(409);
  const preview = await admin.call('POST', path(failed.id) + '/estimate', choice);
  expect(preview.body).toMatchObject({ costUsd: null });
  expect(JSON.stringify(preview.body)).toContain('1000000');
  const budget = '/api/projects/' + project + '/budget';
  await admin.call('PUT', budget, { amountUsd: 0 });
  try {
    expect((await admin.call('POST', path(failed.id), input)).status).toBe(409);
  } finally {
    await admin.call('PUT', budget, { amountUsd: null });
  }
  const { id } = z
    .object({ id: z.string() })
    .parse((await admin.call('POST', path(failed.id), input)).body);
  const grid = () => read(path(failed.id) + '/' + id).then((v) => crossCheckSchema.parse(v));
  const member = (await grid()).rows[0]?.trials[0];
  if (!member) throw new Error('Missing cross-check trial');
  const other = await platform.waitForEnd(member.trialId);
  expect(other).toMatchObject({
    run: null,
    crossCheckId: id,
    terms: trial.terms,
    task: trial.task,
    result: 'passed',
  });
  expect((await grid()).rows[0]?.differsIn).toContain('model');
  expect((await grid()).hint).toContain('passed');
  expect(await readResults(address)).toEqual(before);
  expect(await read(address + '/results/spend')).toEqual(spend);
  expect(experimentTrialsSchema.parse(await read(address + '/trials'))).toEqual(trials);
});

test('the default model only advises when requested, with verified evidence and separately recorded spend', async () => {
  const { admin, project } = platform;
  const models = z
    .array(z.object({ name: z.string(), modelEntryId: z.string() }))
    .parse((await admin.call('GET', '/api/judges')).body);
  const modelEntryId = models.find((m) => m.name === 'qwen4-max')?.modelEntryId;
  expect(
    (await admin.call('PUT', '/api/model-assignments/default_model', { modelEntryId })).status,
  ).toBe(200);
  for (const on of [false, true]) {
    const address = await start({
      main: ['Suggestion evidence', 'Missing evidence'],
      baseline: 'Script tools',
      compared: ['Script comparison'],
      inspection: on ? { suggestFailureCauses: true } : {},
    });
    await waitForResults(address);
    const { plan } = await readExperiment(admin, address);
    const rows = experimentTrialsSchema.parse(
      (await admin.call('GET', address + '/trials?config=' + String(plan.baselineId))).body,
    );
    const spend = spendReportSchema.parse(
      (await admin.call('GET', address + '/results/spend')).body,
    );
    if (on) expect(spend.failureSuggestions.actualUsd).toBeGreaterThan(0);
    else expect(spend.failureSuggestions.actualUsd).toBe(0);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      const read = await platform.readTrial(row.id);
      expect(read.category).toBe('unknown');
      expect(row.taskName).toBe(read.task.name);
      expect(row.configName).toBe('Script tools');
      expect(row.suggestion).toEqual(read.suggestion);
      if (on && read.task.name === 'Suggestion evidence') {
        expect(read.suggestion).toMatchObject({
          category: 'wrong_tool',
          source: 'suggestion',
          evidence: [{ position: 4, quote: 'Reply with the total' }],
        });
        await admin.call('PUT', '/api/projects/' + project + '/trials/' + row.id + '/category', {
          category: read.suggestion?.category,
        });
        expect((await platform.readTrial(row.id)).category).toBe('wrong_tool');
      } else expect(read.suggestion).toBeNull();
    }
  }
});

test('tools and files are omitted only after grading and categorisation', async () => {
  const { admin } = platform;
  const run = async (retainedFiles: 'every_changed_file' | 'none' | 'failed_trials') => {
    const address = await start({
      main: ['Odd text', 'Harness crash', 'Planted file and memory'],
      inspection: {
        retainedFiles,
        traceDetail: retainedFiles === 'every_changed_file' ? 'full' : 'without_tool_output',
      },
    });
    await waitForResults(address);
    const rows = experimentTrialsSchema.parse((await admin.call('GET', address + '/trials')).body);
    const trials = await Promise.all(rows.map((t) => platform.readTrial(t.id)));
    if (retainedFiles !== 'every_changed_file') {
      const refused = await admin.call('POST', address + '/score-versions', { reason: 'Regrade' });
      expect(refused.status).toBe(409);
      expect(JSON.stringify(refused.body)).toContain('retainedFiles: ' + retainedFiles);
    }
    const passed = trials.find((t) => t.task.name === 'Odd text');
    if (!passed) throw new Error('No trial of Odd text');
    const attempt = lastAttempt(passed);
    expect(attempt.output?.finalAnswer).toContain('Half a character');
    expect(passed.totals.modelCalls).toBeGreaterThan(0);
    if (retainedFiles === 'every_changed_file')
      expect(attempt.output?.changedFiles).toHaveLength(1);
    else {
      expect(
        (
          await admin.call(
            'GET',
            '/api/projects/' + platform.project + '/trials/' + passed.id + '/files',
          )
        ).body,
      ).toEqual({ leftOutBy: 'retainedFiles: ' + retainedFiles, files: [] });
      expect(attempt.output?.changedFiles).toEqual([]);
      expect(attempt.trace.filter((e) => e.type === 'tool_result').map((e) => e['output'])).toEqual(
        [''],
      );
      expect(passed.leftOut).toEqual([
        { what: 'tool_output', setting: 'traceDetail', value: 'without_tool_output' },
        { what: 'changed_files', setting: 'retainedFiles', value: retainedFiles },
      ]);
    }
    return trials.map((t) => ({
      category: t.category,
      score: t.grading.score,
      result: t.result,
      settings: t.settings,
      cost: t.totals.costUsd,
    }));
  };
  const full = await run('every_changed_file');
  const budget = await admin.call('GET', '/api/projects/' + platform.project + '/budget');
  expect(budget.status).toBe(200);
  expect(projectBudgetSchema.parse(budget.body).byPurpose.length).toBeGreaterThan(0);
  expect(await run('failed_trials')).toEqual(full);
  expect(await run('none')).toEqual(full);
});

test('a diagnosis while running counts in the recorded comparison', async () => {
  const { admin, project } = platform;
  const address = await start({
    main: ['Wrong answer'],
    trialsPerTask: { main: 6, other: 1 },
    execution: { concurrentTrials: 1 },
  });
  const first = await waitFor('a failure while running', async () => {
    const rows = experimentTrialsSchema.parse((await admin.call('GET', address + '/trials')).body);
    return rows.find((t) => t.state === 'graded');
  });
  expect((await admin.call('GET', address + '/failures')).body).toMatchObject({ rows: [] });
  expect(
    (
      await admin.call('POST', '/api/projects/' + project + '/trials/' + first.id + '/diagnoses', {
        cause: 'platform',
        note: 'Bad environment',
      })
    ).status,
  ).toBe(201);
  const results = await waitForResults(address);
  expect(results.revised).toBeNull();
  expect(results.countedAsFailures.comparisons[0]?.stopped_by).toEqual(
    expect.arrayContaining([expect.objectContaining({ rule: 'too_many_unscored', unscored: 1 })]),
  );
});

test('a task correction regrades all saved replies and ends the task diagnosis', async () => {
  const { admin, project } = platform;
  const root = '/api/projects/' + project;
  const address = await start({ main: ['Wrong answer'] });
  const original = await waitForResults(address);
  const rows = experimentTrialsSchema.parse((await admin.call('GET', address + '/trials')).body);
  const first = rows[0];
  if (!first?.taskId) throw new Error('No trial');
  const path = root + '/trials/' + first.id;
  const before = await Promise.all(rows.map((t) => platform.readTrial(t.id)));
  expect(
    (
      await admin.call('POST', path + '/diagnoses', {
        cause: 'task',
        note: 'Check needs correction',
      })
    ).status,
  ).toBe(201);
  expect((await platform.readTrial(first.id)).result).toBe('not_scored_task_fault');
  await waitFor('diagnosis on score version 1', async () => {
    const r = await readResults(address);
    return r.state === 'worked out' && r.revised?.why === 'Check needs correction'
      ? true
      : undefined;
  });
  const task = root + '/tasks/' + first.taskId;
  const draft = z.object({ content: z.record(z.string(), z.json()) }).parse(
    (
      await admin.call('POST', root + '/drafts', {
        kind: 'task',
        fromVersionId: first.taskVersionId,
      })
    ).body,
  );
  await admin.call('PUT', task + '/draft', {
    ...draft.content,
    reasoning: 'Allow near totals',
    answer: { finalAnswer: '41' },
    checks: [{ type: 'final_answer_contains', name: 'Near', expected: '41' }],
  });
  const { versionId } = z.object({ versionId: z.string() }).parse(
    (
      await admin.call('POST', task + '/versions', {
        basedOnVersionId: first.taskVersionId,
        note: 'Allow 41',
      })
    ).body,
  );
  const versions = address + '/score-versions';
  await acceptCheck(root + '/', versionId);
  expect(
    (
      await admin.call('POST', versions, {
        reason: 'Correct check',
        changes: [{ taskId: first.taskId, versionId }],
      })
    ).status,
  ).toBe(201);
  await waitFor('new score', async () => {
    const data = z
      .array(z.object({ state: z.string() }))
      .parse((await admin.call('GET', versions)).body);
    return data[1]?.state === 'completed' ? true : undefined;
  });
  expect((await admin.call('POST', versions + '/2/official')).status).toBe(201);
  const recorded = '?scoring=recorded&scoreVersion=1';
  const rescored = '?scoring=recorded&scoreVersion=2';
  for (const [query, scoreVersion, result] of [
    [recorded, 1, 'failed_wrong_result'],
    [rescored, 2, 'passed'],
  ] as const) {
    const list = experimentTrialsSchema.parse(
      (await admin.call('GET', address + '/trials' + query)).body,
    );
    expect(list).toMatchObject(rows.map(({ id }) => ({ id, scoreVersion, result })));
    expect((await admin.call('GET', path + query)).body).toMatchObject({
      result,
      grading: {
        checks: [{ name: scoreVersion === 1 ? 'Total stated' : 'Near' }],
        reason: scoreVersion === 1 ? '1 of 1 checks did not pass.' : null,
      },
    });
  }
  expect((await admin.call('GET', path + recorded)).body).toMatchObject({ diagnoses: [] });
  expect((await admin.call('GET', path + rescored)).body).toMatchObject({
    scoreVersion: 2,
    scoredTaskVersionId: versionId,
  });
  expect((await admin.call('GET', path + '?scoreVersion=99')).status).toBe(404);
  const exported = (await admin.call('GET', address + '/export?format=json')).body;
  expect(exported).toMatchObject({
    scoreVersion: 2,
    trials: rows.map(() => ({ result: 'passed', compared: { result: 'passed' } })),
  });
  await replayExport(exported);
  for (const [i, row] of rows.entries()) {
    const changed = await platform.readTrial(row.id);
    expect(changed.result).toBe('passed');
    expect(changed.attempts).toEqual(before[i]?.attempts);
  }
  expect(await readResults(address)).toMatchObject({
    countedAsFailures: original.countedAsFailures,
    revised: { countedAsFailures: { method: { seed: 7 } } },
  });
});

test('an unpublished experiment can be deleted with its runs, traces and trials', async () => {
  const address = await start({ main: recall });
  await waitForResults(address);
  const trials = experimentTrialsSchema.parse(
    (await platform.admin.call('GET', address + '/trials')).body,
  );
  expect(trials.length).toBeGreaterThan(0);
  const budget = async () =>
    projectBudgetSchema.parse(
      (await platform.admin.call('GET', '/api/projects/' + platform.project + '/budget')).body,
    );
  const before = await budget();
  expect(
    (await platform.admin.call('DELETE', address.replace('/experiments/', '/items/experiment/')))
      .status,
  ).toBe(204);
  expect(await budget()).toEqual(before);
  for (const trial of trials)
    expect(
      (
        await platform.admin.call(
          'GET',
          '/api/projects/' + platform.project + '/trials/' + trial.id,
        )
      ).status,
    ).toBe(404);
});

test('only unanimous tasks scored in a majority of every config are low-signal', async () => {
  const { admin, project } = platform;
  const address = await start({
    main: ['Wrong answer', 'Recall 11, both models', 'Recall 01, second model only'],
  });
  await waitForResults(address);
  const get = async (path: string) => (await admin.call('GET', path)).body;
  const list = () => get(address + '/low-signal-tasks');
  const expected = [
    expect.objectContaining({ name: 'Wrong answer', always: 'failed', scoredTrials: 2 }),
    expect.objectContaining({ name: 'Recall 11, both models', always: 'passed', scoredTrials: 2 }),
  ];
  expect(await list()).toHaveLength(2);
  expect(await list()).toEqual(expect.arrayContaining(expected));
  const root = '/api/projects/' + project;
  expect(await get(root + '/low-signal-tasks')).toEqual(expect.arrayContaining(expected));
  const task = z
    .array(z.object({ taskVersionId: z.string(), always: z.string() }))
    .parse(await list())
    .find((t) => t.always === 'failed');
  const row = experimentTrialsSchema
    .parse(await get(address + '/trials'))
    .find((t) => t.taskVersionId === task?.taskVersionId);
  const taskItem = root + '/items/task/' + (row?.taskId ?? '');
  expect((await admin.call('POST', taskItem + '/archive')).status).toBe(201);
  expect(await get(root + '/low-signal-tasks')).not.toContainEqual(
    expect.objectContaining({ taskVersionId: task?.taskVersionId }),
  );
  await admin.call('POST', taskItem + '/restore');
  if (!row) throw new Error('No failed trial');
  await admin.call('POST', root + '/trials/' + row.id + '/diagnoses', {
    cause: 'platform',
    note: 'Fault',
  });
  expect(await list()).toMatchObject([{ always: 'passed' }]);
});

test('only accepting advice from another diagnosis changes a failed trial', async () => {
  const { admin, project } = platform;
  const address = await start({ main: ['Wrong answer'], trialsPerTask: { main: 2, other: 1 } });
  await waitForResults(address);
  const [source, second, target] = experimentTrialsSchema.parse(
    (await admin.call('GET', address + '/trials')).body,
  );
  if (!source || !second || !target) throw new Error('Missing trials');
  const root = '/api/projects/' + project + '/trials/';
  const diagnose = (id: string, cause: string, note: string) =>
    admin.call('POST', root + id + '/diagnoses', { cause, note });
  await diagnose(source.id, 'config', 'Raise the step budget');
  await diagnose(second.id, 'model', 'Try a different model');
  const path = root + target.id + '/suggestions';
  const read = async () => suggestionsSchema.parse((await admin.call('GET', path)).body);
  const list = await read();
  const reject = list.find((s) => s.fix === 'Raise the step budget'),
    accept = list.find((s) => s.fix === 'Try a different model');
  if (!accept || !reject) throw new Error('Missing offers');
  expect(reject.basedOn).toEqual(
    expect.arrayContaining([expect.objectContaining({ trialId: source.id })]),
  );
  expect(
    (
      await admin.call('POST', path + '/' + reject.id + '/reject', {
        reason: 'Budget was sufficient',
      })
    ).status,
  ).toBe(201);
  expect((await read()).filter((s) => s.id === reject.id)).toMatchObject([{ state: 'rejected' }]);
  expect((await platform.readTrial(target.id)).diagnoses).toEqual([]);
  expect(
    (await admin.call('POST', path + '/' + accept.id + '/accept', { note: 'Confirmed' })).status,
  ).toBe(201);
  const expectString: unknown = expect.any(String);
  expect((await platform.readTrial(target.id)).diagnoses).toMatchObject([
    { cause: 'model', note: 'Confirmed', suggestionId: accept.id, byId: expectString },
  ]);
  expect((await read()).some((s) => s.state === 'offered')).toBe(false);
  expect(
    await admin.call('DELETE', address.replace('/experiments/', '/items/experiment/')),
  ).toMatchObject({
    status: 409,
    body: { dependents: containsRow({ kind: 'suggestion_response', id: target.id }) },
  });
});

test('a price first recorded after saving a draft reaches its estimate, trials, spend and budget', async () => {
  const { admin, project } = platform;
  const address = await makeDraft(admin, project, {
    main: ['Missing price'],
    baseline: 'Script tools',
    compared: ['Script comparison'],
  });
  const { name, plan, estimate } = await readExperiment(admin, address);
  const [first, second] = estimate?.configs ?? [];
  if (!first || !second) throw new Error('Missing comparison');
  plan.prices[second.modelEntryId] = { inputUsdPerMillion: 1, outputUsdPerMillion: 1 };
  expect((await admin.call('PUT', address, { name, plan })).status).toBe(200);
  expect((await readExperiment(admin, address)).estimate?.costUsd).toBeNull();
  const model = '/api/model-entries/' + first.modelEntryId;
  const version = async () =>
    modelSchema.parse((await admin.call('GET', model)).body).currentVersion;
  const original = await version();
  const set = async (content: typeof original.content) => {
    expect(
      (
        await admin.call('POST', model + '/versions', {
          baseVersionId: (await version()).id,
          content,
          reason: 'Price a draft',
        })
      ).status,
    ).toBe(201);
  };
  const budget = async () =>
    projectBudgetSchema.parse(
      (await admin.call('GET', '/api/projects/' + project + '/budget')).body,
    );
  const before = await budget();
  try {
    await set({
      ...original.content,
      inputPricePerMillion: 1,
      outputPricePerMillion: 5,
      priceDate: '2026-01-01',
    });
    const preview = await readExperiment(admin, address);
    expect(preview.estimate?.costUsd).toBeGreaterThan(0);
    expect((await admin.call('POST', address + '/start')).status).toBe(202);
    await waitForResults(address);
    // $0.10 reported per config, then 1100 input and 10 output tokens without a reported cost.
    const result = await readExperiment(admin, address);
    expect(result.estimate).toEqual(preview.estimate);
    expect(result.budget?.costUsd).toBe(0.20226);
    expect((await budget()).spentUsd - before.spentUsd).toBeCloseTo(0.20226, 7);
    expect((await listed(address))?.costUsd).toBe(0.20226);
  } finally {
    await set(original.content);
  }
  expect((await readExperiment(admin, address)).budget?.costUsd).toBe(0.20226);
});
