import { projectBudgetSchema } from '../src/experiments/options.schema.js';
import { replayExport } from './replay-export.js';
import { parseComparisonResult } from '@goblet/contracts';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { scriptHarness, versionsToRun } from './platform.js';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { z } from 'zod';
import { WholePlatform } from './whole-platform.js';
import { createTask, saveVersion, validate, accept } from './task-authoring.js';

let platform: WholePlatform;
beforeEach(async () => {
  platform = await WholePlatform.start();
});
afterEach(() => platform.stopClean());

async function waitFor(path: string, ready: (value: unknown) => boolean) {
  let body: unknown;
  return platform.waitFor(
    () => `${path} to change from ${JSON.stringify(body)}`,
    async () => {
      ({ body } = await platform.admin.call('GET', path));
      return ready(body) ? body : undefined;
    },
    120,
    500,
  );
}
const waitForResults = (address: string) =>
  waitFor(
    address + '/results',
    (v) => z.object({ state: z.literal('worked out') }).safeParse(v).success,
  );

const collection = '/api/calibration-replies';
const script = (name: string) =>
  '[canned-model: ' + scriptHarness().manifest.name + '-' + name + ']';
const labels = Array.from({ length: 5 }, (_, i) => ({
  id: String(i + 1),
  met: false,
  note: 'Test mark',
}));

async function assign() {
  const { admin, engineer, project } = platform;
  const judges = z
    .array(z.object({ modelEntryId: z.string(), name: z.string() }))
    .parse(await admin.read('GET', '/api/judges'));
  const id = judges.find((m) => m.name === 'mistral-5-nano')?.modelEntryId ?? '';
  const path = '/api/judges/' + id;
  const choose = async (modelEntryId: string, reason?: string) =>
    (await admin.call('PUT', '/api/model-assignments/judge', { modelEntryId, reason })).status;
  expect(await choose(id, 'First judge')).toBe(200);
  const base = '/api/projects/' + project;

  return { admin, engineer, project, judges, id, path, choose, base };
}
async function rubric() {
  const selected = await assign();
  const { admin, base } = selected;
  const name = 'Judged total';
  const { taskId, task } = await createTask(admin, selected.project, {
    key: 'MARK-1',
    name,
    reviewMode: 'none',
  });
  const content = {
    prompt: 'Compute 40 + 2. [canned-model: judge-total]',
    criteria: [{ id: 'sum', text: 'Gives 42', passExample: 'private-example-42' }],
    answer: { finalAnswer: '42', goodReplies: ['42'], badReplies: ['41'] },
  };
  const addressOf = (versionId: string) => base + '/task-versions/' + versionId;
  async function save(input: unknown, basedOnVersionId: string | null, taskRules: object = {}) {
    const steps = Array.isArray(input) ? input : [input];
    const { versionId } = await saveVersion(admin, task, { ...taskRules, steps }, basedOnVersionId);
    return versionId;
  }
  const validateVersion = (versionId: string) => validate(platform, addressOf(versionId));
  /** Validates it, marks it ready and publishes the tasks with it. */
  async function release(versionId: string) {
    await accept(platform, addressOf(versionId));
    await publish();
  }
  const tries = base + '/rubric-tries';

  return {
    ...selected,
    name,
    task,
    taskId,
    content,
    save,
    validate: validateVersion,
    release,
    addressOf,
    tries,
  };
}
async function publish() {
  const { admin, project } = platform;
  await admin.ok(201, 'POST', '/api/projects/' + project + '/task-sets/' + project + '/versions', {
    note: 'Include rubric',
  });
}
async function calibrate(path: string) {
  const { admin, project } = platform;
  await admin.ok(201, 'POST', path + '/calibrations', { projectId: project });
  return waitFor(path, (v) => z.object({ eligible: z.literal(true) }).safeParse(v).success);
}
/** Marks every reply of the calibration set and calibrates the judge at this address on them. */
async function makeEligible(path: string) {
  for (let n = 1; n <= 30; n++)
    await platform.admin.ok(200, 'PUT', collection + '/' + String(n) + '/labels', labels);
  await calibrate(path);
}

test('an uncalibrated judge can try and validate a rubric but cannot score a trial or experiment', async () => {
  const { admin, base, project, task, taskId, name, save, validate, addressOf, tries, content } =
    await rubric();
  const first = await save({ ...content, answer: { finalAnswer: '42' } }, null);
  expect(await validate(first)).toMatchObject({ state: 'failed' });
  await admin.ok(409, 'POST', addressOf(first) + '/ready');
  await admin.call('POST', task + '/draft', { fromVersionId: first });
  await admin.call('PUT', task + '/draft', { steps: [content] });
  expect((await admin.call('POST', tries, { step: 1, taskId, reply: '42' })).body).toMatchObject({
    judgeCalibrated: false,
    rubric: { passed: true },
  });
  const versionId = await save(content, first);
  expect((await admin.call('POST', tries, { step: 1, versionId, reply: '41' })).body).toMatchObject(
    {
      rubric: { passed: false },
    },
  );
  expect(await validate(versionId)).toMatchObject({
    state: 'passed',
    judgeCalibrated: false,
    checks: [
      { name: 'reference_solution' },
      { name: 'untouched_workspace' },
      { name: 'good_replies' },
      { name: 'bad_replies' },
    ],
  });
  await admin.ok(201, 'POST', addressOf(versionId) + '/ready');
  await publish();
  const calibrated: unknown = expect.stringContaining('calibrated');
  expect(
    (await admin.call('POST', base + '/trials', await versionsToRun(admin, project, name))).body,
  ).toMatchObject({ message: calibrated });
  const plan = { main: [name, 'Order total'], analysis: { rubricPassMark: 70 } };
  const address = await makeDraft(admin, project, plan);
  await admin.ok(409, 'POST', address + '/start', {});
});

test('only people label the calibration set and all thirty replies are needed for eligibility', async () => {
  const { admin, engineer, project } = platform;
  const judges = z
    .array(z.object({ modelEntryId: z.string(), name: z.string() }))
    .parse(await admin.read('GET', '/api/judges'));
  const id = judges.find((m) => m.name === 'mistral-5-nano')?.modelEntryId ?? '';
  const path = '/api/judges/' + id;
  const choose = async (modelEntryId: string, reason?: string) =>
    (await admin.call('PUT', '/api/model-assignments/judge', { modelEntryId, reason })).status;
  expect(await choose(id)).toBe(400);
  expect(await choose(id, 'First judge')).toBe(200);
  const examples = z
    .array(
      z.object({
        number: z.number(),
        knownBad: z.boolean(),
        criteria: z.array(z.unknown()).length(5),
        labels: z.null(),
      }),
    )
    .length(30)
    .parse(await admin.read('GET', collection));
  expect(examples.filter((r) => r.knownBad)).toHaveLength(10);
  await engineer.ok(403, 'PUT', collection + '/1/labels', labels);
  for (const r of examples) {
    if (r.number === 30) {
      await admin.ok(409, 'POST', path + '/calibrations', { projectId: project });
      const saved = z
        .array(z.object({ labels: z.unknown() }))
        .parse(await admin.read('GET', collection));
      expect(saved[0]?.labels).toEqual(labels);
      expect(saved[29]?.labels).toBeNull();
    }
    await admin.ok(200, 'PUT', collection + '/' + String(r.number) + '/labels', labels);
  }
  expect((await admin.call('POST', path + '/calibrations/estimate')).body).toMatchObject({
    calls: 30,
    costUsd: null,
  });
  const done = await calibrate(path);
  const price: unknown = expect.closeTo(0.3);
  expect(done).toMatchObject({
    calibrations: [
      {
        completed: 30,
        costUsd: price,
        figures: { agreed: 150, bad_failed: 10, eligible: true },
      },
    ],
  });

  await admin.ok(
    409,
    'PUT',
    collection + '/1/labels',
    labels.map((m) => ({ ...m, met: true })),
  );
});
// Seed real marks, a rubric and four scored trials through the API. Each
// mutation test has its own eligibility, budget and recorded score versions.
async function scored() {
  const setup = await rubric();
  const { admin, project, name, content, release, save, path, id } = setup;
  const first = await save({ ...content, answer: { finalAnswer: '42' } }, null);
  await admin.call('POST', setup.task + '/draft', { fromVersionId: first });
  const versionId = await save(content, first);
  await release(versionId);
  const plan = { main: [name, 'Order total'], analysis: { rubricPassMark: 70 } };
  const address = await makeDraft(admin, project, plan);
  await makeEligible(path);
  const draftForJudge = await readExperiment(admin, address);
  draftForJudge.plan.prices[id] = { inputUsdPerMillion: 1, outputUsdPerMillion: 3 };
  await admin.ok(200, 'PUT', address, { name: draftForJudge.name, plan: draftForJudge.plan });
  const review = (await readExperiment(admin, address)).review;
  await admin.ok(202, 'POST', address + '/start', {});
  const worked = await waitForResults(address);
  const versions = address + '/score-versions';
  const read = async () =>
    z
      .array(
        z.object({
          number: z.number(),
          state: z.string(),
          official: z.boolean(),
          results: z.unknown(),
          scores: z.array(
            z.object({
              trialId: z.string(),
              taskVersionId: z.string(),
              ending: z.string(),
              score: z.number().nullable(),
            }),
          ),
        }),
      )
      .parse(await platform.admin.read('GET', versions));
  const initial = await read();

  return {
    ...setup,
    first,
    review,
    versionId,
    address,
    draftForJudge,
    worked,
    versions,
    read,
    initial,
  };
}

test('judge spend, warnings and retry evidence keep reference answers private', async () => {
  const {
    admin,
    engineer,
    base,
    project,
    id,
    path,
    tries,
    first,
    review,
    name,
    versions,
    initial,
    address,
    worked,
    draftForJudge,
  } = await scored();
  expect(draftForJudge.estimate?.judge).toMatchObject({
    calls: 2,
    inputTokens: 2000,
    outputTokens: 1000,
    modelEntryId: id,
  });
  expect(review.readiness.some((r) => r.state === 'warning' && r.text.includes('family'))).toBe(
    true,
  );
  expect((await readExperiment(admin, address)).plan.analysis).toMatchObject({
    rubricPassMark: 70,
    judgeModelEntryId: id,
  });
  const trial = await platform.runTrial(name, 'House config');
  expect(trial).toMatchObject({
    result: 'passed',
    realModel: 'mistral-5-nano',
    judgeModelEntryId: id,
    grade: {
      assessments: [{ step: 1, status: 'completed', grade: { rubric_result: { score: 100 } } }],
    },
  });
  expect((await admin.call('GET', address + '/results/spend')).body).toMatchObject({
    judge: { estimatedUsd: 0.005 },
    estimate: { judge: { calls: 2, costUsd: 0.005 } },
  });
  const warnings: unknown = expect.arrayContaining([
    expect.stringContaining('family'),
    expect.stringContaining('80%'),
  ]);
  expect(worked).toMatchObject({ limitations: warnings });
  expect((await engineer.call('GET', address + '/validity')).body).toMatchObject({
    // The canned judge agrees with all 150 marks.
    judge: {
      name: 'mistral-5-nano',
      realModel: 'mistral-5-nano',
      agreement: { percent: 100, total: 150 },
    },
    tasks: { reviewed: 0, total: 2 },
  });
  expect(trial.grading.answer?.finalAnswer).toBe('42');
  const hidden = await platform.readTrial(trial.id, engineer);
  expect(hidden.grading.answer).toBeUndefined();
  expect(hidden.grading.criteria[0]?.passExample).toBeUndefined();
  expect(hidden.grading.criteria[0]?.failExample).toBeUndefined();
  expect(hidden.grading.criteria[0]?.quote).toBeTruthy();
  expect(hidden.grading.criteria[0]?.reason).toBeTruthy();
  expect(hidden.grading.score).toBe(trial.grade?.score);
  expect(hidden.grading.rule).toEqual(trial.grade?.scoring);
  expect(trial.judgeCalls).toBeGreaterThan(0);
  expect(trial.judgeCostUsd).toBeGreaterThan(0);
  expect(trial.totals.modelCalls).toBe(1);
  const budget = projectBudgetSchema.parse(await admin.read('GET', base + '/budget'));
  const spent = (purpose: string) => budget.byPurpose.find((p) => p.purpose === purpose)?.spentUsd;
  expect(spent('calibration')).toBeCloseTo(0.3);
  expect(spent('judge')).toBeGreaterThan(0);
  await admin.call('PUT', base + '/budget', { amountUsd: 0 });
  try {
    await admin.ok(409, 'POST', versions, { reason: 'Judge again' });
    await admin.ok(409, 'POST', path + '/calibrations', { projectId: project });
    await admin.ok(409, 'POST', tries, { step: 1, versionId: first, reply: '42' });
  } finally {
    await admin.call('PUT', base + '/budget', { amountUsd: null });
  }
  for (const format of ['json', 'csv']) {
    const file = (await admin.call('GET', address + '/export?format=' + format)).body;
    const contents = JSON.stringify(file);
    for (const hidden of [
      'private-example-42',
      'goodReplies',
      'badReplies',
      'finalAnswer',
      'test_files',
      'password',
      'apiKey',
      'passExample',
      'failExample',
    ])
      expect(contents).not.toContain(hidden);
    if (format === 'json') {
      const rows = z
        .object({ trials: z.array(z.object({ judgeCostUsd: z.number().nullable() })) })
        .parse(file);
      expect(rows.trials.some((t) => (t.judgeCostUsd ?? 0) > 0)).toBe(true);
      expect(contents).toContain('"assessments"');
    }
  }
  const fault = initial[0]?.scores.find((s) => s.ending === 'not_scored_judge_fault');
  expect(fault?.score).toBeNull();
  const evidence = await platform.readTrial(fault?.trialId ?? '');
  expect(evidence.judgeCalls).toBe(4);
  expect(evidence.grading.fault).toBeTruthy();
  expect(evidence.attempts).toHaveLength(1);
  expect(evidence.attempts[0]?.output?.finalAnswer).toContain('No answer');
});

test('an external Oracle rescores blinded replies before the revised results become official', async () => {
  const { admin, engineer, address, versions, versionId, read, initial, content } = await scored();
  const original = initial[0]?.scores.filter((s) => s.taskVersionId === versionId) ?? [];
  expect(original.map((s) => s.ending).sort()).toEqual(['not_scored_judge_fault', 'passed']);
  const path = address + '/oracle-scores';
  const reason = { reason: 'Check both saved replies against the total.' };
  await engineer.ok(403, 'POST', path, reason);
  const started = await admin.call('POST', path, reason);
  expect(started).toMatchObject({ status: 201, body: { number: 2, state: 'waiting' } });
  const score = path + '/' + z.object({ id: z.guid() }).parse(started.body).id;
  const until = (expected: string) =>
    waitFor(score, (value) => {
      const { state } = z.object({ state: z.string() }).parse(value);
      return state === expected || state === 'failed';
    });
  const waiting = await until('awaiting_marks');
  expect(waiting).toMatchObject({ state: 'awaiting_marks', pending: 2, official: false });
  await admin.ok(409, 'POST', versions + '/2/official');
  const { assessments } = z
    .object({
      assessments: z.array(z.object({ id: z.guid(), position: z.literal(1) })).length(2),
    })
    .parse(waiting);
  const replies: string[] = [];
  for (const { id } of assessments) {
    const assessment = score + '/' + id;
    await engineer.ok(403, 'GET', assessment);
    const evidence = (await admin.call('GET', assessment)).body;
    const { reply } = z.object({ reply: z.string() }).parse(evidence);
    replies.push(reply);
    expect(evidence).toEqual({
      scope: 'step',
      reply,
      files: [],
      pass_mark: 70,
      trajectory: [{ session: 1, prompt: content.prompt, reply, files: [], removed_files: [] }],
      criteria: [{ id: 'sum', text: 'Gives 42', weight: 1, required: false }],
    });
    const met = reply.includes('42');
    const mark = { id: 'sum', met, reason: met ? 'Correct total' : 'No total given', quote: reply };
    const submit = (marks: unknown[]) => admin.call('POST', assessment, { marks });
    expect((await submit([{ ...mark, quote: 'Invented evidence' }])).status).toBe(400);
    expect((await submit([mark, mark])).status).toBe(400);
    expect(await submit([mark])).toMatchObject({
      status: 201,
      body: {
        pending: 2 - replies.length,
        rubric: {
          score: met ? 100 : 0,
          passed: met,
          marks: [{ ...mark, weight: 1, required: false }],
        },
      },
    });
    expect((await submit([mark])).status).toBe(404);
  }
  expect(replies.sort()).toEqual(['No answer.', 'The total is 42.']);
  expect(await until('completed')).toMatchObject({
    state: 'completed',
    pending: 0,
    official: false,
  });
  const revised = await read();
  expect(revised[0]).toEqual(initial[0]);
  expect(revised[1]?.scores).toHaveLength(4);
  for (const { trialId, ending } of original)
    expect(revised[1]?.scores.find((s) => s.trialId === trialId)).toMatchObject(
      ending === 'passed'
        ? { ending: 'passed', score: 100 }
        : { ending: 'failed_wrong_result', score: 0 },
    );
  await admin.ok(201, 'POST', versions + '/2/official');
  expect((await read()).map((v) => v.official)).toEqual([false, true]);
  expect((await admin.call('GET', address + '/results')).body).toMatchObject({
    scoreVersion: 2,
    revised: revised[1]?.results,
  });
});

test('a revised rubric changes official scoring and leaves published evidence and the original judge pinned', async () => {
  const {
    admin,
    engineer,
    base,
    id,
    path,
    tries,
    versionId,
    task,
    taskId,
    save,
    addressOf,
    content,
    versions,
    read,
    initial,
    address,
    worked,
    judges,
    choose,
  } = await scored();
  const reportPath = address + '/report';
  const chosenTrialIds = initial[0]?.scores.slice(0, 2).map((s) => s.trialId);
  await admin.call('PUT', reportPath, {
    chosenTrialIds,
    notes: '',
    recommendation: 'Collect more data',
    conclusion: 'Too few tasks',
  });
  const published = (await admin.call('POST', reportPath + '/publish')).body;
  const limits = z
    .object({ limitations: z.array(z.object({ code: z.string(), limits: z.boolean() })) })
    .parse(published).limitations;
  for (const code of ['judge_family_under_test', 'trials_not_scored'])
    expect(limits).toContainEqual({ code, limits: true });
  expect((await admin.call('POST', versions + '/estimate', {})).body).toMatchObject({
    calls: 2,
    costUsd: null,
  });
  await engineer.ok(403, 'POST', versions, { reason: 'Not mine' });
  await admin.ok(400, 'POST', versions, { reason: 'Exclude', excluded: [{ taskId, reason: ' ' }] });
  const excluded = [{ taskId, reason: 'Ambiguous wording' }];
  expect((await admin.call('POST', versions + '/estimate', { excluded })).body).toMatchObject({
    calls: 0,
    costUsd: 0,
  });
  const order = z
    .array(z.object({ taskId: z.string(), name: z.string() }))
    .parse(await admin.read('GET', base + '/tasks'))
    .find((t) => t.name === 'Order total');
  const changed = await save(
    {
      ...content,
      reasoning: 'Only exact totals',
      answer: { ...content.answer, files: [{ path: 'total.txt', content: '42' }] },
      criteria: [{ id: 'sum', text: 'The sum must be 42', required: true }],
      checks: [
        {
          type: 'unit_tests',
          name: 'Hidden',
          command: 'sleep 2; pytest -q',
          test_files: [
            {
              path: 'test_total.py',
              content: 'def test_total(): assert open("total.txt").read() == "42"',
            },
          ],
        },
      ],
    },
    versionId,
  );
  const replacement = { reason: 'Revised scoring', changes: [{ taskId, versionId: changed }] };
  for (const suffix of ['', '/estimate'])
    await admin.ok(409, 'POST', versions + suffix, replacement);
  await accept(platform, addressOf(changed));
  const runPath = base + '/runs';
  const runBefore = z
    .object({ runs: z.array(z.object({ id: z.string() })) })
    .parse(await admin.read('GET', runPath)).runs[0];
  const detail = runPath + '/' + (runBefore?.id ?? '');
  const pinned = (await admin.call('GET', detail)).body;
  expect(pinned).toMatchObject({ judge: { modelEntryId: id } });
  expect((await admin.call('GET', runPath)).body).toMatchObject({
    leftOutTasks: [{ taskId, rescore: true }],
  });
  const question = await save(
    { ...content, prompt: 'Another question [canned-model: judge-total]' },
    changed,
  );
  expect((await admin.call('GET', runPath)).body).toMatchObject({
    leftOutTasks: [{ taskId, rescore: true }],
  });
  await accept(platform, addressOf(question));
  await admin.ok(409, 'POST', versions, {
    reason: 'Question',
    changes: [{ taskId, versionId: question }],
  });
  expect((await admin.call('GET', runPath)).body).toMatchObject({
    leftOutTasks: [{ taskId, why: 'The question changed. Rerun this task.' }],
  });
  const change = {
    reason: 'Revised scoring',
    judgeModelEntryId: id,
    changes: [{ taskId, versionId: changed }],
    excluded: [{ taskId: order?.taskId, reason: 'Invalid order file' }],
  };
  await admin.ok(201, 'POST', versions, change);
  await waitFor(
    versions,
    (v) => z.array(z.object({ state: z.string() })).parse(v)[1]?.state === 'running',
  );
  await admin.ok(409, 'POST', versions + '/2/official');
  await platform.compose('kill', 'orchestrator');
  await platform.compose('start', 'orchestrator');
  await waitFor(
    versions,
    (v) => z.array(z.object({ state: z.string() })).parse(v)[1]?.state === 'completed',
  );
  const after = await read();
  expect(after[0]).toEqual(initial[0]);
  expect(after[1]?.scores).toHaveLength(2);
  expect(after[1]?.scores.every((s) => s.taskVersionId === changed)).toBe(true);
  await admin.ok(201, 'POST', versions + '/2/official');
  expect((await read()).map((v) => v.official)).toEqual([false, true]);
  expect((await admin.call('GET', address + '/results')).body).toMatchObject({
    scoreVersion: 2,
    excluded: change.excluded,
    reviews: [{ taskVersionId: changed }],
    revised: { ...z.record(z.string(), z.unknown()).parse(after[1]?.results) },
  });
  for (const [number, count] of [
    [1, 4],
    [2, 2],
  ] as const) {
    const listed = await admin.call(
      'GET',
      address + '/trials?scoring=recorded&scoreVersion=' + String(number),
    );
    expect(listed.body).toHaveLength(count);
  }
  const experimentId = address.split('/').at(-1);
  const list = z
    .array(z.object({ id: z.string(), mainTasks: z.number(), scoreVersion: z.number().optional() }))
    .parse(await admin.read('GET', base + '/experiments'));
  expect(list.find((e) => e.id === experimentId)).toMatchObject({ mainTasks: 1, scoreVersion: 2 });
  const report = z
    .object({
      agentCostOnly: z.boolean(),
      judge: z.object({ actualUsd: z.number() }),
      none: z.array(z.string()),
    })
    .parse(await admin.read('GET', address + '/results/spend'));
  expect(report.agentCostOnly).toBe(false);
  expect(report.none).not.toContain('Judge');
  expect(report.judge.actualUsd).toBeGreaterThan(0);
  const exported = (await admin.call('GET', address + '/export?format=json')).body;
  expect(exported).toMatchObject({
    scoreVersion: 2,
    excluded: change.excluded,
    changes: change.changes,
    ...z.record(z.string(), z.unknown()).parse(after[1]?.results),
  });
  const file = await replayExport(exported);
  expect(file.trials).toHaveLength(4);
  expect(file.trials.filter((t) => t.compared === null)).toHaveLength(2);
  const csv = z.string().parse(await admin.read('GET', address + '/export?format=csv'));
  expect(csv).toContain('scoreVersion,excluded');
  expect(csv).toContain(',2,true,');
  expect(csv).toContain(',2,false,');
  const historyRows = z.object({
    runs: z.array(
      z.object({
        id: z.string(),
        role: z.string(),
        scoreVersion: z.number(),
        recorded: z.unknown(),
      }),
    ),
    leftOutTasks: z.array(z.object({ taskId: z.string() })),
  });
  for (const [scoring, number, forms] of [
    ['current', 2, after[1]?.results],
    ['original', 1, worked],
  ] as const) {
    for (const choice of ['counted-as-failures', 'left-out']) {
      const form = choice === 'left-out' ? 'leftOut' : 'countedAsFailures';
      const [recorded] = parseComparisonResult(
        z.record(z.string(), z.unknown()).parse(forms)[form],
      ).comparisons;
      if (!recorded) throw new Error('Missing planned comparison');
      const query = 'scoring=' + scoring + '&awaiting-diagnosis=' + choice;
      const rows = historyRows.parse(await admin.read('GET', runPath + '?' + query));
      const a = rows.runs.find((r) => r.role === 'baseline'),
        b = rows.runs.find((r) => r.role === 'compared');
      if (!a || !b) throw new Error('Missing runs');
      expect(b.scoreVersion).toBe(number);
      expect(b.recorded).toEqual(recorded);
      expect(rows.leftOutTasks.some((t) => t.taskId === order?.taskId)).toBe(number === 2);
      expect(
        (await admin.call('GET', runPath + '/compare?a=' + a.id + '&b=' + b.id + '&' + query)).body,
      ).toMatchObject({ planned: true, verdict: recorded.verdict, b: { recorded } });
    }
  }
  const other = judges.find((m) => m.modelEntryId !== id)?.modelEntryId ?? '';
  expect(await choose(other, 'Try another')).toBe(200);
  expect(await choose(id, 'Go back')).toBe(200);
  const trail = z
    .object({
      entries: z.array(
        z.object({
          number: z.number(),
          reason: z.string(),
          by: z.object({ id: z.string() }),
          differences: z.array(z.object({ part: z.literal('judge') })).nonempty(),
          effect: z.object({ kind: z.string(), savedReplies: z.number(), free: z.boolean() }),
          usedBy: z.object({ runs: z.array(z.unknown()) }),
        }),
      ),
    })
    .parse(await admin.read('GET', base + '/trail?changed=judge')).entries;
  expect(trail.map((e) => [e.number, e.reason])).toEqual([
    [3, 'Go back'],
    [2, 'Try another'],
    [1, 'First judge'],
  ]);
  expect(trail[0]?.effect).toMatchObject({ kind: 'rescore', free: false });
  expect(trail[0]?.effect.savedReplies).toBeGreaterThan(1);
  expect(trail.map((e) => e.usedBy.runs.length)).toEqual([0, 0, 2]);
  const assignment =
    z
      .object({ entries: z.array(z.object({ versionId: z.string() })) })
      .parse(await admin.read('GET', base + '/trail?kind=judge')).entries[0]?.versionId ?? '';
  expect(
    (
      await admin.call(
        'GET',
        base + '/versions/compare?kind=judge&a=' + assignment + '&b=' + assignment,
      )
    ).body,
  ).toMatchObject({ differences: [] });
  expect((await admin.call('GET', address + '/repeat-preview')).body).toMatchObject({
    plan: { analysis: { judgeModelEntryId: id, rubricPassMark: 70 } },
  });
  expect((await admin.call('GET', reportPath + '/versions/1')).body).toEqual(published);
  const graded = after[1]?.scores.find((s) => s.ending === 'failed_wrong_result');
  const updated = await platform.readTrial(graded?.trialId ?? '');
  expect(updated.grade?.test_runs[0]?.failed).toBe(1);
  const hidden = await platform.readTrial(updated.id, engineer);
  expect(hidden.grading.assessments[0]?.answer).toBeUndefined();
  expect(hidden.grading.assessments[0]?.criteria[0]?.quote).toBeTruthy();
  expect(hidden.grade?.assessments?.[0]?.grade?.test_runs[0]?.output).toBe('');
  expect(hidden.grade?.assessments?.[0]?.grade?.checks[0]?.found).toBeNull();
  expect(hidden.grade?.checks[0]?.found).toBeNull();
  expect(updated.attempts).toHaveLength(1);
  expect(updated.attempts[0]?.ending).toBe('passed');
  await admin.ok(201, 'POST', versions + '/1/official');
  expect((await admin.call('GET', address + '/results')).body).toEqual(worked);
  await admin.call('POST', task + '/draft', { fromVersionId: question });
  await admin.call('PUT', task + '/draft', {
    steps: [{ ...content, prompt: '[canned-model: changed-judge]' }],
  });
  await admin.call('POST', tries, { step: 1, taskId, reply: '42' });
  expect((await admin.call('GET', path)).body).toMatchObject({ eligible: false });
  expect((await admin.call('GET', detail)).body).toEqual(pinned);
  const preview = await admin.call('GET', address + '/repeat-preview');
  expect(JSON.stringify(preview.body)).toContain('original judge');
  await admin.ok(409, 'POST', address + '/score-versions', { reason: 'Changed judge' });
});

test('new calibration replies are blind until marked and preserve the experiment they came from', async () => {
  const { admin, project, path, name, initial, address } = await scored();
  const trial = await platform.runTrial(name, 'House config');
  const candidates = z
    .array(z.looseObject({ trialId: z.string() }))
    .parse(await admin.read('GET', collection + '/candidates'));
  const candidate = candidates.find((r) => r.trialId === trial.id);
  expect(candidate).toMatchObject({ hidden: true });
  expect(candidate).not.toHaveProperty('judge');
  expect(candidate).not.toHaveProperty('configVersionId');
  const added = collection + '/replies';
  const add = async (trialId: string) =>
    z
      .looseObject({ id: z.string(), hidden: z.literal(true), state: z.literal('marking') })
      .parse(await admin.read('POST', added, { trialId, knownBad: false }));
  const reply = await add(trial.id);
  expect(reply).not.toHaveProperty('judge');
  const item = added + '/' + reply.id;
  await admin.ok(409, 'POST', item + '/finish');
  const human = [{ id: 'sum', met: true, note: 'Correct total' }];
  await admin.ok(200, 'PUT', item + '/marks', human);
  const resumed = (await admin.call('GET', added)).body;
  expect(resumed).toMatchObject([{ marks: human, hidden: true }]);
  expect(resumed).not.toHaveProperty('0.judge');
  expect(resumed).not.toHaveProperty('0.configVersionId');
  expect((await admin.call('POST', item + '/finish')).body).toMatchObject({
    state: 'labelled',
    hidden: false,
    configVersionId: trial.config.versionId,
    judge: { marks: [{ met: true }] },
  });
  const another = candidates.find((r) => initial[0]?.scores.some((s) => s.trialId === r.trialId));
  if (!another) throw new Error('No experiment reply');
  const remove = address.replace('/experiments/', '/items/experiment/');
  await admin.call('POST', remove + '/archive');
  expect((await admin.call('GET', collection + '/candidates')).body).not.toContainEqual(
    expect.objectContaining({ trialId: another.trialId }),
  );
  await admin.call('POST', remove + '/restore');
  const marking = await add(another.trialId);
  const refusal = await admin.ok(409, 'DELETE', remove);
  expect(
    z.object({ dependents: z.array(z.object({ kind: z.string(), id: z.string() })) }).parse(refusal)
      .dependents,
  ).toContainEqual({ kind: 'calibration_reply', id: marking.id });
  expect((await admin.call('POST', path + '/calibrations/estimate')).body).toMatchObject({
    calls: 31,
  });
  await admin.ok(201, 'POST', path + '/calibrations', { projectId: project });
  await waitFor(
    path,
    (v) =>
      z
        .object({
          calibrations: z.array(z.object({ completed: z.number(), figures: z.unknown() })),
        })
        .safeParse(v)
        .data?.calibrations.some((c) => c.completed === 31 && !!c.figures) ?? false,
  );
});

test('a changed check cannot rescore through a previously skipped step, even on a history read', async () => {
  const { admin, project, base, name, taskId, save, release } = await rubric();
  const steps = (expected: string) => [
    {
      prompt: 'Calculate the total.',
      stopOnFailure: true,
      answer: { finalAnswer: expected },
      checks: [{ name: 'Total', type: 'final_answer_contains', expected }],
    },
    {
      prompt: 'Explain the total.',
      answer: { files: [{ path: 'explanation.txt', content: 'Explanation' }] },
      checks: [{ name: 'Explanation', type: 'file_exists', path: 'explanation.txt' }],
    },
  ];
  const original = await save(steps('43'), null);
  await release(original);
  const trial = await platform.runTrial(name, 'House config');
  expect(trial).toMatchObject({
    result: 'failed_wrong_result',
    grade: {
      stopped_at: 1,
      assessments: [
        { step: 1, status: 'completed', grade: { passed: false } },
        { step: 2, status: 'skipped', grade: null },
      ],
    },
  });
  const address = await makeDraft(admin, project, {
    main: [name],
    inspection: { retainedFiles: 'none' },
  });
  await admin.ok(202, 'POST', address + '/start', {});
  await waitForResults(address);
  // Files were discarded, but the only check needing them is still skipped.
  const stillStopped = await save(steps('44'), original);
  await release(stillStopped);
  expect((await admin.call('GET', base + '/runs?scoring=current')).body).toMatchObject({
    leftOutTasks: [],
    sharedTasks: [{ taskId, rescored: true }],
  });
  const path = address + '/score-versions';
  const changeTo = (versionId: string) => ({
    reason: 'Correct the expected total',
    changes: [{ taskId, versionId }],
  });
  const scores = z.array(z.object({ state: z.string() }));
  await admin.ok(201, 'POST', path, changeTo(stillStopped));
  await waitFor(path, (v) => scores.parse(v)[1]?.state === 'completed');
  const revised = await save(steps('42'), stillStopped);
  await release(revised);
  const why: unknown = expect.stringMatching(/rerun/i);
  expect((await admin.call('GET', base + '/runs?scoring=current')).body).toMatchObject({
    leftOutTasks: [{ taskId, why, rescore: false }],
  });
  await admin.ok(201, 'POST', path, changeTo(revised));
  const result = await waitFor(path, (v) => scores.parse(v)[2]?.state === 'failed');
  expect(result).toMatchObject([
    { official: true },
    { state: 'completed' },
    { state: 'failed', official: false, error: why },
  ]);
  await admin.ok(409, 'POST', path + '/3/official');
});

test('a history refresh needs new task marks when a changed stop rule shortens the trajectory', async () => {
  const { admin, path, project, base, name, taskId, content, save, release } = await rubric();
  await makeEligible(path);
  const steps = (stopOnFailure: boolean) => [
    {
      prompt: 'Prepare the workspace. ' + script('step-evidence'),
      stopOnFailure,
      answer: { finalAnswer: '43' },
      checks: [{ name: 'Total', type: 'final_answer_equals', expected: '43' }],
    },
    {
      prompt: 'Compute the total.',
      answer: { finalAnswer: '41' },
      checks: [{ name: 'Reply', type: 'final_answer_equals', expected: '41' }],
    },
  ];
  const task = { answer: content.answer, criteria: content.criteria };
  const original = await save(steps(false), null, task);
  await release(original);
  const address = await makeDraft(admin, project, {
    main: [name],
    baseline: 'Script tools',
    compared: ['Script comparison'],
  });
  await admin.ok(202, 'POST', address + '/start', {});
  await waitForResults(address);
  const current = () => admin.call('GET', base + '/runs?scoring=current');
  expect((await current()).body).toMatchObject({ leftOutTasks: [] });
  const revised = await save(steps(true), original, task);
  await release(revised);
  expect((await current()).body).toMatchObject({
    leftOutTasks: [{ taskId, rescore: true }],
  });
});

test('a private stop decision reuses the judge marks and includes the whole task once', async () => {
  const { path, name, content, save, release } = await rubric();
  await makeEligible(path);
  const check = { name: 'Total', type: 'final_answer_contains', expected: '42' };
  const final = { answer: { finalAnswer: '42' }, checks: [check] };
  const version = await save(
    [
      { ...content, stopOnFailure: true },
      { ...final, prompt: 'later-private-instruction', session: 2, resetWorkspace: true },
    ],
    null,
    { ...final, taskWeight: 2 },
  );
  await release(version);
  const trial = await platform.runTrial(name, 'House config');
  // The canned judge needs exactly one retry, and refuses any future prompt.
  expect(trial).toMatchObject({
    judgeCalls: 2,
    result: 'passed',
    grade: {
      score: 100,
      assessments: [
        { step: 1, grade: { rubric_result: { score: 100 } } },
        { step: 2, grade: { checks: [{ outcome: 'passed' }] } },
        { step: null, weight: 2, grade: { checks: [{ outcome: 'passed' }] } },
      ],
    },
  });
});

test.each(['none', 'failed_trials'] as const)(
  'cancelling after a saved step respects retainedFiles=%s during cleanup',
  async (retainedFiles) => {
    const { admin, base, project, name, save, release } = await rubric();
    const path = 'planted.txt';
    const version = await save(
      [
        {
          prompt: script('plant'),
          answer: { files: [{ path, content: 'planted in the workspace' }] },
          checks: [{ name: 'Contents', type: 'file_content_contains', path, expected: 'planted' }],
          stopOnFailure: true,
        },
        {
          prompt: script('wait'),
          session: 2,
          answer: { finalAnswer: 'I waited.' },
          checks: [{ name: 'Report', type: 'final_answer_equals', expected: 'I waited.' }],
        },
      ],
      null,
    );
    await release(version);
    const address = await makeDraft(admin, project, {
      main: [name],
      baseline: 'Script tools',
      compared: ['Script comparison'],
      inspection: { retainedFiles, traceDetail: 'without_tool_output' },
    });
    await admin.ok(202, 'POST', address + '/start', {});
    const [{ id }] = z
      .tuple([z.object({ id: z.guid() })], z.unknown())
      .parse(await admin.read('GET', address + '/trials'));
    await platform.waitForTrial(id, (trial) =>
      trial.attempts.some((attempt) =>
        attempt.trace.some(
          (event) => event.type === 'task_step_started' && event['position'] === 2,
        ),
      ),
    );
    await admin.ok(200, 'POST', address + '/cancel');
    const omitted = async () => {
      const trial = await platform.readTrial(id);
      expect(trial).toMatchObject({
        state: 'cancelled',
        result: null,
        leftOut: [
          { what: 'tool_output', setting: 'traceDetail', value: 'without_tool_output' },
          { what: 'changed_files', setting: 'retainedFiles', value: retainedFiles },
        ],
        attempts: [{ output: { changedFiles: [], removedFiles: [] } }],
      });
      const steps = trial.attempts.flatMap((a) => a.output?.steps ?? []);
      expect(steps[0]).toMatchObject({ position: 1, finalAnswer: 'I wrote a file and a memory.' });
      expect(steps.every((step) => step.prompt === null && step.changes === null)).toBe(true);
      const events = trial.attempts.flatMap((a) => a.trace).filter((e) => e.type === 'tool_result');
      expect(events.length).toBeGreaterThan(0);
      expect(events.every((event) => event['output'] === '')).toBe(true);
      expect((await admin.call('GET', base + '/trials/' + id + '/files')).body).toEqual({
        leftOutBy: 'retainedFiles: ' + retainedFiles,
        files: [],
      });
    };
    await omitted();
    await platform.waitUntilClean();
    await omitted();
    await waitForResults(address);
    const estimate = await admin.call('POST', address + '/score-versions/estimate', {});
    expect(estimate.body).toMatchObject({ calls: 0, costUsd: 0 });
  },
);

test('a step judge credits a restored file but cannot cite an input or earlier file as new work', async () => {
  const { admin, path, name, content, save, release } = await rubric();
  await makeEligible(path);
  const version = await save(
    [
      {
        prompt: 'Prepare the workspace. ' + script('step-evidence'),
        answer: { finalAnswer: '41' },
        checks: [{ name: 'Reply', type: 'final_answer_equals', expected: '41' }],
      },
      { ...content, prompt: 'Compute the total.', files: [{ path: 'input.txt', content: '42' }] },
      { ...content, prompt: 'Restore the total.' },
    ],
    null,
    { startingFiles: [{ path: 'total.txt', content: '42' }] },
  );
  await release(version);
  // The scripted judge tries to quote 42 before 41. Only a new reply or file can support it.
  const trial = await platform.runTrial(name);
  const evidence = trial.attempts.at(-1)?.output?.steps;
  expect(evidence).toMatchObject([
    { position: 1, status: 'completed', finalAnswer: '41' },
    { position: 2, finalAnswer: '41', changes: { files: [] } },
    {
      position: 3,
      changes: { files: [{ path: 'total.txt', change: 'changed', before: '41', after: '42' }] },
    },
  ]);
  expect(evidence?.[0]?.changes?.files).toContainEqual(
    expect.objectContaining({ path: 'total.txt', before: '42', after: '41' }),
  );
  expect(trial.grade?.assessments).toMatchObject([
    { grade: { passed: true } },
    { grade: { passed: false, rubric_result: { marks: [{ quote: '41' }] } } },
    { grade: { passed: true, rubric_result: { marks: [{ quote: '42' }] } } },
  ]);
  const saved = await admin.call('POST', collection + '/replies', {
    trialId: trial.id,
    knownBad: true,
  });
  const earlier: unknown = expect.arrayContaining([{ path: 'previous.txt', content: '42' }]);
  expect(saved.body).toMatchObject({
    scope: 'step',
    reply: '41',
    files: [],
    trajectory: [
      { session: 1, reply: '41', files: earlier },
      { session: 1, prompt: 'Compute the total.', reply: '41', files: [] },
    ],
    hidden: true,
  });
  expect(saved.body).not.toHaveProperty('judge');
});

test('a file name survives the size limit, but a new check of its contents requires a rerun', async () => {
  const { admin, project, base, name, taskId, save, release } = await rubric();
  const path = 'large.txt';
  const step = {
    prompt: 'Write a file. ' + script('large-text'),
    answer: { files: [{ path, content: '42' }] },
  };
  const first = await save(
    { ...step, checks: [{ name: 'Created', type: 'file_exists', path }] },
    null,
  );
  await release(first);
  const address = await makeDraft(admin, project, {
    main: [name],
    baseline: 'Script tools',
    compared: ['Script comparison'],
  });
  await admin.ok(202, 'POST', address + '/start', {});
  await waitForResults(address);
  const versions = address + '/score-versions';
  const scores = z.array(z.object({ state: z.string() }));
  await admin.ok(201, 'POST', versions, { reason: 'Check presence again' });
  const done = await waitFor(versions, (v) => scores.parse(v)[1]?.state === 'completed');
  expect(done).toMatchObject([{}, { scores: [{ ending: 'passed' }, { ending: 'passed' }] }]);
  const revised = await save(
    { ...step, checks: [{ name: 'Total', type: 'file_content_contains', path, expected: '42' }] },
    first,
  );
  await release(revised);
  const why: unknown = expect.stringMatching(/rerun/i);
  expect((await admin.call('GET', base + '/runs?scoring=current')).body).toMatchObject({
    leftOutTasks: [{ taskId, why, rescore: false }],
  });
  const change = { reason: 'Check the content', changes: [{ taskId, versionId: revised }] };
  await admin.ok(201, 'POST', versions, change);
  const failed = await waitFor(versions, (v) => scores.parse(v)[2]?.state === 'failed');
  expect(failed).toMatchObject([{}, {}, { official: false, error: why }]);
});

test('original Oracle grading waits for external marks without reserving the one experiment place', async () => {
  const { admin, project, content, name, save, release } = await rubric();
  const version = await save(content, null);
  await release(version);
  const address = await makeDraft(admin, project, {
    main: [name],
    execution: { concurrentTrials: 1 },
  });
  const initial = await readExperiment(admin, address);
  const saved = await admin.call('PUT', address, {
    name: initial.name,
    plan: {
      ...initial.plan,
      oracle: true,
      analysis: { ...initial.plan.analysis, judgeModelEntryId: null },
    },
  });
  expect(saved).toMatchObject({ status: 200, body: { plan: { oracle: true } } });
  const start = await admin.call('POST', address + '/start', {});
  expect(start).toMatchObject({ status: 202 });
  const [original] = z
    .array(z.object({ id: z.guid(), number: z.literal(1), oracle: z.literal(true) }))
    .parse(await admin.read('GET', address + '/score-versions'));
  if (!original) throw new Error('Missing original score version');
  const path = address + '/oracle-scores/' + original.id;
  const work = z.object({
    state: z.literal('awaiting_marks'),
    pending: z.literal(2),
    assessments: z.object({ id: z.guid() }).array(),
  });
  const { assessments } = work.parse(await waitFor(path, (r) => work.safeParse(r).success));
  for (const a of assessments) {
    const endpoint = path + '/' + a.id;
    const { reply } = z.object({ reply: z.string() }).parse(await admin.read('GET', endpoint));
    await admin.ok(201, 'POST', endpoint, {
      marks: [{ id: 'sum', met: reply.includes('42'), reason: 'Check the total', quote: reply }],
    });
  }
  await waitFor(path, (v) => z.object({ state: z.literal('completed') }).safeParse(v).success);
  const [score] = z
    .array(z.object({ scores: z.object({ ending: z.string() }).array() }))
    .parse(await admin.read('GET', address + '/score-versions'));
  expect(score?.scores.map((s) => s.ending).sort()).toEqual(['failed_wrong_result', 'passed']);
  expect((await admin.call('GET', address + '/results')).body).toMatchObject({
    state: 'worked out',
  });
});
