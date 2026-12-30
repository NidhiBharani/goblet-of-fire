import type { Plan } from '../src/experiments/plan.js';
import { expect, test } from 'vitest';
import { z } from 'zod';
import { exploratoryResultsSchema } from '../src/experiments/results.schema.js';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import {
  platform,
  listed,
  start,
  waitForResults,
  nth,
  recall,
  anyNumberValue,
} from './result-fixture.js';

// Both readers use the recorded scores. Neither changes the comparison.
async function completedComparison() {
  // Every trial of Slow check is Failed: awaiting diagnosis.
  const address = await start({
    main: [...recall, 'Slow check'],
    compared: ['Second model', 'Second build'],
    analysis: { minimumDifference: 30 },
  });
  const { countedAsFailures, leftOut, awaitingDiagnosis } = await waitForResults(address);
  const { plan, state } = await readExperiment(platform.admin, address);

  return { address, plan, state, countedAsFailures, leftOut, awaitingDiagnosis };
}
let comparison: ReturnType<typeof completedComparison> | undefined;
function recorded() {
  return (comparison ??= completedComparison());
}
test('a completed experiment has a verdict for each planned comparison, with awaiting diagnosis counted and left out', async () => {
  const { address, plan, state, countedAsFailures, leftOut, awaitingDiagnosis } = await recorded();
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
});

test('exploring a pair outside the plan leaves the recorded verdicts intact', async () => {
  const { address, plan, countedAsFailures, leftOut, awaitingDiagnosis } = await recorded();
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

/** The selected configs of a plan, without the ids of its private copies. */
const cellsOf = ({ matrix }: Plan) =>
  matrix?.cells.map(({ key, selected, resolved }) => ({ key, selected, resolved }));

test('a config that passes less is worse, and one that passes the same is inconclusive', async () => {
  // The report compares this attempt to previous use of the same task and model change.
  await waitForResults(await start({ main: ['Recall 01, second model only'] }));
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
    .parse(await platform.admin.read('GET', address + '/report'));
  expect(draft.findings[1]?.words).toContain('more independent main tasks');
  expect(draft.findings[1]?.words).not.toMatch(/inconclusive/i);
  expect((await listed(address))?.verdicts[1]).toMatchObject({
    verdict: 'inconclusive',
    points: 0,
  });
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
      { id: first.id, verdicts: [{ verdict: 'worse' }, { verdict: 'inconclusive', points: 0 }] },
    ],
    plan: {
      hypothesis: first.plan.hypothesis,
      tasks: first.plan.tasks,
      compared: first.plan.compared.map(({ label }) => ({ label })),
    },
  });
  // The same configs, in private copies of its own (ADR-0016).
  expect(cellsOf(followUp.plan)).toEqual(cellsOf(first.plan));
  expect(followUp.plan.baselineId).not.toBe(first.plan.baselineId);
  expect(followUp.plan.sampleSize?.request.trials).toBe(followUp.plan.trialsPerTask.main);
  expect(followUp.plan.sampleSize?.request.expected_pass_rate).toBe(0.95);
  const followUpReport = await admin.call('GET', address.replace(first.id, next.id) + '/report');
  expect(followUpReport.body).toMatchObject({ earlierExperiments: followUp.earlierExperiments });
  expect(
    z
      .object({ limitations: z.array(z.object({ code: z.string(), count: z.number() })) })
      .parse(followUpReport.body).limitations,
  ).toContainEqual({ code: 'earlier_attempts', count: 1 });
  await admin.ok(409, 'POST', address + '/start');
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

test('three planned pairs share the same three runs, with exact trial links and no exploratory replay', async () => {
  const address = await start({
    main: ['Recall 01, second model only'],
    compared: ['Second model', 'Second build'],
    comparisons: [['Second model', 'Second build']],
  });
  const { countedAsFailures, leftOut } = await waitForResults(address);
  const { plan, lock, estimate } = await readExperiment(platform.admin, address);
  const [b, c] = plan.compared;
  if (!b || !c) throw new Error('Missing configs');
  const reference = b.configVersionId,
    config = c.configVersionId;
  expect(lock?.plannedComparisons).toBe(3);
  expect(lock?.runs).toHaveLength(3);
  expect(lock?.trials.finished).toBe(3);
  expect(estimate?.configs).toHaveLength(3);
  for (const result of [countedAsFailures, leftOut]) {
    expect(result.method.comparisons).toBe(3);
    expect(result.configs).toHaveLength(3);
    expect(result.comparisons).toMatchObject([
      { reference: plan.baselineId, config: reference, main_tasks: { points: 100 } },
      { reference: plan.baselineId, config, main_tasks: { points: 0 } },
      { reference, config, main_tasks: { points: -100 } },
    ]);
  }
  expect((await listed(address))?.verdicts[2]).toMatchObject({
    referenceId: reference,
    configVersionId: config,
    label: 'Second build against Second model',
  });
  const report = await platform.admin.call('GET', address + '/report');
  expect(report.body).toMatchObject({ findings: [{}, {}, { reference, config }] });
  for (const [from, to] of [
    [reference, config],
    [config, reference],
  ] as const) {
    await platform.admin.ok(
      400,
      'GET',
      address + '/results/exploratory?baselineId=' + from + '&configVersionId=' + to,
    );
  }
  const runs = '/api/projects/' + platform.project + '/runs';
  const history = z
    .object({
      runs: z.array(z.object({ id: z.guid(), configVersion: z.object({ versionId: z.guid() }) })),
    })
    .parse(await platform.admin.read('GET', runs));
  const runId = (versionId: string) =>
    history.runs.find((r) => r.configVersion.versionId === versionId)?.id;
  const original = runId(reference);
  const changed = runId(config);
  if (!original || !changed) throw new Error('Missing planned runs');
  for (const query of ['?a=' + original + '&b=' + changed, '?a=' + changed + '&b=' + original]) {
    const comparison = await platform.admin.call('GET', runs + '/compare' + query);
    expect(comparison.body).toMatchObject({
      planned: true,
      a: { id: original, role: 'reference' },
      b: { id: changed, role: 'compared', recorded: { main_tasks: { points: -100 } } },
      referenceId: reference,
      configVersionId: config,
      verdict: 'no_verdict',
    });
  }
  const trials = z
    .array(z.object({ id: z.string(), configVersionId: z.string() }))
    .parse(await platform.admin.read('GET', address + '/trials'));
  const url =
    address +
    '/tasks/' +
    (plan.tasks[0]?.taskVersionId ?? '') +
    '/trial-pair?referenceId=' +
    reference +
    '&configVersionId=' +
    config;
  expect((await platform.admin.call('GET', url)).body).toEqual({
    left: trials.find((v) => v.configVersionId === reference)?.id,
    right: trials.find((v) => v.configVersionId === config)?.id,
  });
});

test('run pages and exploratory pairs say that grading is away, and a report draft still opens', async () => {
  const { address, plan } = await recorded();
  const [one, two] = plan.compared;
  if (!one || !two) throw new Error('Missing configs');
  const runs = '/api/projects/' + platform.project + '/runs';
  const id = address.split('/').at(-1) ?? '';
  const pair = `?baselineId=${one.configVersionId}&configVersionId=${two.configVersionId}`;
  await platform.compose('stop', 'grading');
  try {
    expect(await platform.admin.call('GET', runs + '?experiment=' + id)).toMatchObject({
      status: 503,
      body: { message: 'Run figures are unavailable.' },
    });
    expect(await platform.admin.call('GET', address + '/results/exploratory' + pair)).toMatchObject(
      {
        status: 503,
        body: { message: 'The grading service could not compare this pair. Try again later.' },
      },
    );
    await platform.admin.ok(200, 'GET', address + '/report');
  } finally {
    await platform.compose('start', 'grading');
  }
  await expect
    .poll(
      async () =>
        (await platform.admin.call('GET', address + '/results/exploratory' + pair)).status,
      { timeout: 60_000 },
    )
    .toBe(200);
});
