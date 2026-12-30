import { dashboardSchema } from '../src/reports/dashboard.schema.js';
import { channelPair } from './channel-pair.js';
import { scriptHarness } from './platform.js';
import { containsRow } from './contains-row.js';
import { runHistorySchema } from '../src/reports/runs.schema.js';
import { projectBudgetSchema } from '../src/experiments/options.schema.js';
import { setTimeout } from 'node:timers/promises';
import { expect, test } from 'vitest';
import { z } from 'zod';
import { experimentTrialsSchema } from '../src/experiments/experiment.schema.js';
import { spendReportSchema, taskResultsSchema } from '../src/experiments/results.schema.js';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { lastAttempt } from './trial-answers.js';
import {
  platform,
  listed,
  readResults,
  start,
  waitFor,
  waitForResults,
  nth,
  recall,
} from './result-fixture.js';
import { editModel } from './edit-model.js';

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
  const dashboard = dashboardSchema.parse(
    await platform.admin.read('GET', '/api/projects/' + platform.project + '/dashboard'),
  );
  const runs = dashboard.runs.filter((r) => address.endsWith(r.experiment.id));
  expect(runs).toHaveLength(2);
  for (const run of runs) expect(run.reliability).toMatchObject({ clean: 0, total: 2, value: 0 });
  expect(nth(countedAsFailures.comparisons, 0)).toMatchObject({
    verdict: 'no_verdict',
    stopped_by: [{ rule: 'too_few_main_tasks', main_tasks: 1, needed: 10 }],
  });
});

test('figures shown before need no grading service until a diagnosis or an official score changes them', async () => {
  const { admin, engineer, project } = platform;
  const address = await start({ main: ['Recall 01, second model only'], other: ['Slow check'] });
  await waitForResults(address);
  const root = '/api/projects/' + project;
  const ofExperiment = async <T extends { experiment: { id: string } }>(
    path: string,
    schema: z.ZodType<{ runs: T[] }>,
  ) => {
    const { runs } = schema.parse(await admin.read('GET', root + path));
    return runs.filter((r) => address.endsWith(r.experiment.id));
  };
  const dashboard = () => ofExperiment('/dashboard', dashboardSchema);
  const history = () => ofExperiment('/runs?scope=experiment', runHistorySchema);
  const shown = await dashboard();
  const runs = await history();
  expect(shown.map((r) => r.passRate?.value)).toEqual([0, 0.5]);
  expect(shown.map((r) => r.scoredTrials)).toEqual([2, 2]);

  await platform.compose('stop', 'grading');
  try {
    expect(await dashboard()).toEqual(shown);
    expect(await history()).toEqual(runs);
  } finally {
    await platform.compose('up', '--no-deps', '--wait', 'grading');
  }

  const [pending] = experimentTrialsSchema.parse(
    await admin.read('GET', address + '/trials?awaiting-diagnosis=only&main=false'),
  );
  if (!pending) throw new Error('No trial awaits a diagnosis');
  const diagnosis = { cause: 'platform', note: 'The check ran out of time' };
  await engineer.ok(201, 'POST', root + '/trials/' + pending.id + '/diagnoses', diagnosis);
  await waitFor('the revised results', async () => {
    const results = await readResults(address);
    return (results.state === 'worked out' && results.revised) || undefined;
  });
  const diagnosed = await history();
  // The task has no score in one run any more, so neither run counts it.
  expect(diagnosed.map((r) => r.scoredTrials)).toEqual([1, 1]);
  expect(diagnosed.map((r) => r.passRate?.value)).toEqual([1, 0]);

  const [main] = runs[0]?.taskVersions.filter((t) => t.main) ?? [];
  const versions = address + '/score-versions';
  await admin.ok(201, 'POST', versions, {
    reason: 'Leave the recall task out',
    excluded: [{ taskId: main?.taskId, reason: 'Its question is unclear' }],
  });
  await waitFor('the new score version', async () => {
    const states = z.array(z.object({ state: z.string() }));
    return states.parse(await admin.read('GET', versions))[1]?.state === 'completed' || undefined;
  });
  expect(await history()).toEqual(diagnosed);
  await admin.ok(201, 'POST', versions + '/2/official');
  expect((await history()).map((r) => r.passRate?.value ?? null)).not.toEqual([1, 0]);
  // The dashboard keeps the scores each experiment was decided on.
  expect(await dashboard()).toEqual(shown);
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
  await platform.admin.ok(200, 'PUT', address, { name, plan: { ...plan, prices } });
  await platform.admin.ok(202, 'POST', address + '/start');
  const locked = await readExperiment(platform.admin, address);
  const results = await waitForResults(address);
  for (const form of ['countedAsFailures', 'leftOut'] as const) {
    const { configs } = results[form];
    expect(configs).toHaveLength(2);
    for (const { pass_rate, figures } of configs) {
      for (const figure of [
        pass_rate,
        figures.cost_per_trial_usd,
        figures.cost_per_passed_task_usd,
        figures.median_duration_ms,
        figures.tokens_per_trial,
      ]) {
        expect(figure).toMatchObject({ state: 'known', interval: { level: 0.95 } });
      }
      expect(pass_rate).toMatchObject({ value: form === 'leftOut' ? 1 : 0.5 });
      // Missing price reports $0.10 then 1,110 unpriced tokens. Slow check adds a failed trial.
      if (form === 'leftOut')
        expect(figures.cost_per_passed_task_usd).toMatchObject({ value: 0.10111 });
      else if (figures.cost_per_passed_task_usd.state === 'known')
        expect(figures.cost_per_passed_task_usd.value).toBeGreaterThan(0.10111);
    }
  }
  // Each trial's own page has the same prices, for the trial and for each of its attempts.
  const trials = experimentTrialsSchema.parse(
    await platform.admin.read('GET', address + '/trials'),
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
    await platform.admin.read('GET', address + '/results/spend'),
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
  expect(results.leftOut.configs[0]?.pass_rate).toEqual({
    state: 'missing',
    reason: 'no_task_mostly_scored',
  });
  expect(results.countedAsFailures.configs[0]?.figures.cost_per_passed_task_usd).toEqual({
    state: 'missing',
    reason: 'no_passed_trial',
  });
  const history = z
    .object({ runs: z.array(z.object({ id: z.guid(), experiment: z.object({ id: z.guid() }) })) })
    .parse(await platform.admin.read('GET', '/api/projects/' + platform.project + '/runs'));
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
});

test('a missing price leaves the run cost and actual spend unknown', async () => {
  const unknown = await start({ main: ['Missing price'] });
  await waitForResults(unknown);
  const runs = z
    .object({ runs: z.array(z.object({ id: z.string() })) })
    .parse(await platform.admin.read('GET', '/api/projects/' + platform.project + '/runs'));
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
    .parse(await platform.admin.read('GET', unknown + '/report'));
  expect(report.findings[0]?.words).toContain('No verdict');
  expect(report.limitations).toContainEqual({ code: 'few_tasks', limits: true });
  expect(await listed(unknown)).toMatchObject({ costUsd: null });
  const figures = (await waitForResults(unknown)).countedAsFailures.configs[0]?.figures;
  for (const figure of [figures?.cost_per_trial_usd, figures?.cost_per_passed_task_usd])
    expect(figure).toEqual({ state: 'missing', reason: 'unknown' });
  expect((await platform.admin.call('GET', unknown + '/results/spend')).body).toMatchObject({
    agents: { actualUsd: null },
    total: { actualUsd: null, incomplete: true },
  });
});

test('an unpublished experiment can be deleted with its runs, traces and trials', async () => {
  const address = await start({ main: recall });
  await waitForResults(address);
  const trials = experimentTrialsSchema.parse(
    await platform.admin.read('GET', address + '/trials'),
  );
  expect(trials.length).toBeGreaterThan(0);
  const budget = async () =>
    projectBudgetSchema.parse(
      await platform.admin.read('GET', '/api/projects/' + platform.project + '/budget'),
    );
  const before = await budget();
  await platform.admin.ok(204, 'DELETE', address.replace('/experiments/', '/items/experiment/'));
  expect(await budget()).toEqual(before);
  for (const trial of trials)
    await platform.admin.ok(
      404,
      'GET',
      '/api/projects/' + platform.project + '/trials/' + trial.id,
    );
});

test('a price first recorded after saving a draft reaches its estimate, trials, spend and budget', async () => {
  const { admin, project } = platform;
  // Pinned to the real model that the proxy reports now: a rate never covers a pin of another one.
  await channelPair(admin, '/api/projects/' + project, 'Priced later');
  const address = await makeDraft(admin, project, {
    main: ['Missing price'],
    baseline: ['Priced later', 'Script tools'],
    compared: ['Script comparison'],
  });
  const { name, plan, estimate } = await readExperiment(admin, address);
  const [first, second] = estimate?.configs ?? [];
  if (!first || !second) throw new Error('Missing comparison');
  plan.prices[second.modelEntryId] = { inputUsdPerMillion: 1, outputUsdPerMillion: 1 };
  await admin.ok(200, 'PUT', address, { name, plan });
  expect((await readExperiment(admin, address)).estimate?.costUsd).toBeNull();
  const { change, restore } = await editModel(admin, first.modelEntryId);
  const budget = async () =>
    projectBudgetSchema.parse(await admin.read('GET', '/api/projects/' + project + '/budget'));
  const before = await budget();
  try {
    await change({
      inputPricePerMillion: 1,
      outputPricePerMillion: 5,
      priceUnpricedPins: true,
      priceDate: '2026-01-01',
    });
    const preview = await readExperiment(admin, address);
    expect(preview.estimate?.costUsd).toBeGreaterThan(0);
    await admin.ok(202, 'POST', address + '/start');
    await waitForResults(address);
    // $0.10 reported per config, then 1100 input and 10 output tokens without a reported cost.
    const result = await readExperiment(admin, address);
    expect(result.estimate).toEqual(preview.estimate);
    expect(result.budget?.costUsd).toBe(0.20226);
    expect((await budget()).spentUsd - before.spentUsd).toBeCloseTo(0.20226, 7);
    expect((await listed(address))?.costUsd).toBe(0.20226);
  } finally {
    await restore();
  }
  expect((await readExperiment(admin, address)).budget?.costUsd).toBe(0.20226);
});

test('two catalog pins and an explicit version price charge only unreported calls', async () => {
  const { admin, project } = platform;
  const root = '/api/projects/' + project;
  const manifest = scriptHarness().manifest;
  const first = await channelPair(
    admin,
    root,
    'Initial price',
    manifest.name,
    {},
    manifest.version,
  );
  const { original, change, restore } = await editModel(admin, first.model.modelEntryId);
  const priced = async (rate: number) => {
    await change({
      inputPricePerMillion: rate,
      outputPricePerMillion: 5,
      priceDate: '2026-12-01',
    });
    return (await channelPair(admin, root, 'Rate ' + String(rate))).model.versionId;
  };
  try {
    const ids = [await priced(1), await priced(3), first.model.versionId];
    const address = await makeDraft(admin, project, { main: ['Missing price'], compared: [] });
    const { plan, name } = await readExperiment(admin, address);
    plan.prices[original.id] = { inputUsdPerMillion: 2, outputUsdPerMillion: 5 };
    await admin.ok(200, 'PUT', address, { name, plan });
    await admin.ok(201, 'POST', address + '/matrix', {
      modelConfigVersionIds: ids,
      harnessConfigVersionIds: [first.harness.versionId],
    });
    await admin.ok(202, 'POST', address + '/start');
    await waitForResults(address);
    // $0.10 reported, then 1,100 input and 10 output at each version's rate.
    const [task] = taskResultsSchema.parse(await admin.read('GET', address + '/results/tasks'));
    expect(task?.configs.map((c) => c.countedAsFailures.costUsd)).toEqual([
      0.10115, 0.10335, 0.10225,
    ]);
    expect((await readExperiment(admin, address)).budget?.costUsd).toBe(0.30675);
  } finally {
    await restore();
  }
});

test('deployment and cell saving follow official task exclusions and the latest diagnosis', async () => {
  const { admin, project } = platform;
  const root = '/api/projects/' + project;
  const manifest = scriptHarness().manifest;
  const { model, pair, harness } = await channelPair(
    admin,
    root,
    'Scored evidence',
    manifest.name,
    { instructions: 'Check evidence.' },
    manifest.version,
  );
  // Priced calls made the proxy report another model. Its warning stays until an admin approves it.
  expect(
    (await admin.call('POST', '/api/model-entries/' + model.modelEntryId + '/approve', {})).status,
  ).toBe(201);
  const address = await makeDraft(admin, project, {
    main: ['Wrong answer'],
    other: ['Order total'],
    compared: [],
  });
  await admin.ok(201, 'POST', address + '/matrix', {
    modelConfigVersionIds: [pair.modelConfigVersionId],
    harnessConfigVersionIds: [pair.harnessConfigVersionId],
    settings: { stepBudget: [harness.settings.stepBudget, 8] },
  });
  await admin.ok(202, 'POST', address + '/start');
  await waitForResults(address);
  const { plan } = await readExperiment(admin, address);
  const trials = experimentTrialsSchema.parse(await admin.read('GET', address + '/trials'));
  const failed = trials.find(
    (t) => t.configVersionId === plan.baselineId && t.taskName === 'Wrong answer',
  );
  const taskId = trials.find((t) => t.taskName === 'Order total')?.taskId;
  if (!failed || !taskId) throw new Error('Missing evidence');
  const diagnose = async (cause: string) => {
    await admin.ok(201, 'POST', root + '/trials/' + failed.id + '/diagnoses', {
      cause,
      note: 'Inspect this trial',
    });
  };
  const preview = async () => (await admin.call('POST', root + '/deployments/preview', pair)).body;
  const save = () =>
    admin.call('POST', address + '/results/save-configs', {
      configVersionId: plan.baselineId,
      reason: 'Reuse settings',
      modelName: 'Reviewed pair',
    });
  await diagnose('platform');
  // Order total independently qualifies until the official score excludes it.
  expect(await preview()).toMatchObject({ evaluated: true });
  const versions = address + '/score-versions';
  await admin.ok(201, 'POST', versions, {
    reason: 'Limit the comparison',
    excluded: [{ taskId, reason: 'Out of scope' }],
  });
  await expect
    .poll(async () => (await admin.call('GET', versions)).body, { timeout: 60000 })
    .toMatchObject([{ number: 1 }, { number: 2, state: 'completed' }]);
  await admin.ok(201, 'POST', versions + '/2/official');
  expect((await admin.call('GET', address + '/results/tasks')).body).toMatchObject([
    { configs: [{ countedAsFailures: { scored: 0 } }, { countedAsFailures: { scored: 1 } }] },
  ]);
  expect(await preview()).toMatchObject({ evaluated: false, warnings: ['Not evaluated'] });
  expect((await save()).status).toBe(409);
  await diagnose('model');
  expect(await preview()).toMatchObject({ evaluated: true });
  expect((await save()).status).toBe(201);
});
