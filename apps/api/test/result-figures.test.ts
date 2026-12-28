import { modelSchema } from '../src/models/models.schema.js';
import { containsRow } from './contains-row.js';
import { projectBudgetSchema } from '../src/experiments/options.schema.js';
import { setTimeout } from 'node:timers/promises';
import { expect, test } from 'vitest';
import { z } from 'zod';
import { experimentTrialsSchema } from '../src/experiments/experiment.schema.js';
import { costAndLatency, spendReportSchema } from '../src/experiments/results.schema.js';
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
});

test('a missing price leaves the run cost and actual spend unknown', async () => {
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
