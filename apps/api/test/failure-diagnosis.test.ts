import { runConfigName, savedPair } from './platform.js';
import { containsRow } from './contains-row.js';
import { projectBudgetSchema } from '../src/experiments/options.schema.js';
import { failuresSchema, suggestionsSchema } from '../src/trials/failures.schema.js';
import { oracleFailureSchema, oracleFailuresSchema } from '../src/trials/trial.schema.js';
import { crossCheckSchema } from '../src/trials/cross-check.schema.js';
import { replayExport } from './replay-export.js';
import { statusSchema } from '../src/status/status.schema.js';
import { expect, onTestFinished, test } from 'vitest';
import { z } from 'zod';
import { experimentTrialsSchema } from '../src/experiments/experiment.schema.js';
import { spendReportSchema } from '../src/experiments/results.schema.js';
import { readExperiment } from './experiment-drafts.js';
import { lastAttempt } from './trial-answers.js';
import { platform, readResults, start, waitFor, waitForResults } from './result-fixture.js';

test('the Oracle diagnoses a failure immediately and a Reviewer can correct it from limited evidence', async () => {
  const { admin, engineer, project } = platform;
  const reviewer = await platform.reviewer();
  const address = await start({ main: ['Wrong answer', 'Recall 01, second model only'] });
  await waitForResults(address);
  const rows = experimentTrialsSchema.parse(await admin.read('GET', address + '/trials'));
  const failed = rows.find((t) => t.taskName === 'Wrong answer');
  const passed = rows.find((t) => t.countsAs === 'passed');
  if (!failed || !passed) throw new Error('Missing trials');
  const root = '/api/projects/' + project;
  const list = root + '/oracle-failures';
  const path = root + '/trials/' + failed.id;
  const page = async (offset: number) =>
    oracleFailuresSchema.parse(
      await reviewer.read('GET', list + '?limit=1&offset=' + String(offset)),
    );
  await reviewer.ok(403, 'GET', address);
  await reviewer.ok(403, 'GET', path);
  await reviewer.ok(403, 'PUT', path + '/category', { category: 'loop' });
  await reviewer.ok(400, 'GET', list + '?limit=101');
  await reviewer.ok(400, 'GET', list + '?offset=-1');
  const first = await page(0);
  expect(first.failures).toHaveLength(1);
  expect(first.total).toBeGreaterThanOrEqual(3);
  expect((await page(1)).failures[0]?.trialId).not.toBe(first.failures[0]?.trialId);
  expect(await page(first.total)).toMatchObject({ total: first.total, failures: [] });
  const evidence = async () => {
    const { body } = await reviewer.call('GET', path + '/oracle-failure');
    expect(body).not.toHaveProperty('grade');
    expect(body).not.toHaveProperty('modelEntryVersion');
    expect(body).not.toHaveProperty('grading.answer');
    expect(body).not.toHaveProperty('attempts.0.output');
    return oracleFailureSchema.parse(body);
  };
  const before = await evidence();
  expect(before).toMatchObject({
    trialId: failed.id,
    taskName: 'Wrong answer',
    diagnosis: null,
    result: 'failed_wrong_result',
  });
  expect(before.attempts.at(-1)?.trace.some((e) => e.type === 'model_call')).toBe(true);
  const good = root + '/trials/' + passed.id;
  const input = { cause: 'platform', note: 'Unavailable test environment' };
  await reviewer.ok(409, 'GET', good + '/oracle-failure');
  await reviewer.ok(409, 'POST', good + '/oracle-diagnoses', input);
  await engineer.ok(400, 'POST', path + '/diagnoses', { ...input, source: 'oracle' });
  await engineer.ok(400, 'POST', path + '/oracle-diagnoses', { ...input, note: '  ' });
  for (const [i, cause] of ['model', 'harness', 'config', 'task', 'platform'].entries()) {
    const result =
      cause === 'task' || cause === 'platform'
        ? 'not_scored_' + cause + '_fault'
        : 'failed_wrong_result';
    const diagnosis = { cause, source: 'oracle', number: i + 1, trialId: failed.id };
    const saved = await engineer.call('POST', path + '/oracle-diagnoses', { ...input, cause });
    expect(saved).toMatchObject({ status: 201, body: diagnosis });
    expect(await evidence()).toMatchObject({ diagnosis, result });
  }
  const excluded = oracleFailuresSchema.parse(await reviewer.read('GET', list));
  expect(excluded.failures.find((row) => row.trialId === failed.id)).toMatchObject({
    result: 'not_scored_platform_fault',
    diagnosis: { source: 'oracle', cause: 'platform' },
  });
  const sibling = rows.find((t) => t.taskName === failed.taskName && t.id !== failed.id);
  if (!sibling) throw new Error('Missing second failure');
  const offers = suggestionsSchema.parse(
    await engineer.read('GET', root + '/trials/' + sibling.id + '/suggestions'),
  );
  expect(offers.find((s) => s.fix === input.note)?.basedOn).toMatchObject([
    { trialId: failed.id, by: 'Oracle' },
  ]);
  const corrected = await reviewer.call('POST', path + '/diagnoses', {
    cause: 'model',
    note: 'The environment worked. The reply gave the wrong number.',
  });
  expect(corrected).toMatchObject({ status: 201, body: { number: 6, source: 'human' } });
  const after = await evidence();
  expect(after.result).toBe('failed_wrong_result');
  expect(after.diagnoses.map((d) => d.source)).toEqual([
    'human',
    'oracle',
    'oracle',
    'oracle',
    'oracle',
    'oracle',
  ]);
  expect((await platform.readTrial(failed.id)).diagnoses).toEqual(after.diagnoses);
  const trail = await admin.call('GET', root + '/trail?kind=diagnosis&itemId=' + failed.id);
  expect(trail.body).toMatchObject({
    entries: containsRow({
      number: 6,
      differences: containsRow({ name: 'Diagnosis source', before: 'oracle', after: 'human' }),
    }),
  });
});

test('drill-down, labels and corrections use the same failures, preserving recorded results', async () => {
  const { admin, engineer, project } = platform;
  const address = await start({ main: ['Recall 01, second model only'], other: ['Slow check'] });
  const original = await waitForResults(address);
  const { plan } = await readExperiment(admin, address);
  const list = async (q: string) =>
    experimentTrialsSchema.parse(await admin.read('GET', address + '/trials?' + q));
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
    '&main=false&counts-as=failed&category=unknown';
  expect(await list(filter)).toEqual([trial]);
  const root = '/api/projects/' + project;
  const path = root + '/trials/' + trial.id;
  for (const category of ['wrong_tool', 'loop'])
    await engineer.ok(200, 'PUT', path + '/category', { category });
  const labelled = await platform.readTrial(trial.id);
  expect(labelled.category).toBe('loop');
  expect(labelled.labels.map((l) => l.category)).toEqual(['loop', 'wrong_tool', 'unknown']);
  const failures = async () => failuresSchema.parse(await admin.read('GET', address + '/failures'));
  const diff = trial.configVersionId === plan.baselineId ? -1 : 1;
  expect((await failures()).rows.find((r) => r.category === 'loop')?.counts[1]?.change).toBe(diff);
  expect(await list(filter)).toHaveLength(0);
  for (const cause of ['model', 'config', 'harness', 'platform', 'task']) {
    await engineer.ok(201, 'POST', path + '/diagnoses', { cause, note: 'Evidence for ' + cause });
    const read = await platform.readTrial(trial.id);
    expect(read.attempts[0]?.ending).toBe('failed_awaiting_diagnosis');
    expect(read.result).toBe(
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
    .parse(await admin.read('GET', root + '/runs?config-version=' + trial.configVersionId))
    .runs.find((r) => r.number === trial.runNumber);
  if (!run) throw new Error('Missing diagnosed run');
  const detail = root + '/runs/' + run.id;
  for (const scoring of ['current', 'original']) {
    const row = z
      .object({ byTask: z.array(z.object({ taskId: z.string(), passRate: z.unknown() })) })
      .parse(await admin.read('GET', detail + '?scoring=' + scoring));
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
  const pair = await savedPair(admin, '/api/projects/' + project, 'Second model');
  const choice = { pairs: [pair], trialsPerConfig: 1 };
  await admin.ok(409, 'POST', path(failed.id) + '/estimate', { pairs: [pair, pair] });
  const input = { ...choice, hypothesis: 'Another model may pass' };
  await admin.ok(409, 'POST', path(passed.id) + '/estimate', choice);
  await admin.ok(409, 'POST', path(failed.id), input);
  const preview = await admin.call('POST', path(failed.id) + '/estimate', choice);
  expect(preview.body).toMatchObject({ costUsd: null });
  expect(JSON.stringify(preview.body)).toContain('1000000');
  const budget = '/api/projects/' + project + '/budget';
  await admin.call('PUT', budget, { amountUsd: 0 });
  try {
    await admin.ok(409, 'POST', path(failed.id), input);
  } finally {
    await admin.call('PUT', budget, { amountUsd: null });
  }
  const { id } = z
    .object({ id: z.string() })
    .parse(await admin.read('POST', path(failed.id), input));
  const grid = () => read(path(failed.id) + '/' + id).then((v) => crossCheckSchema.parse(v));
  const member = (await grid()).rows[0]?.trials[0];
  if (!member) throw new Error('Missing cross-check trial');
  const other = await platform.waitForEnd(member.trialId);
  expect(other).toMatchObject({
    run: null,
    crossCheckId: id,
    terms: trial.terms,
    task: trial.task,
    config: pair,
    result: 'passed',
  });
  expect(await grid()).toMatchObject({
    task: trial.task,
    rows: [{ config: pair, trials: [{ trialId: other.id }] }],
  });
  expect((await grid()).rows[0]?.differsIn).toContain('model');
  expect((await grid()).hint).toContain('passed');
  expect(await readResults(address)).toEqual(before);
  expect(await read(address + '/results/spend')).toEqual(spend);
  expect(experimentTrialsSchema.parse(await read(address + '/trials'))).toEqual(trials);
});

test.each([false, true])(
  'the default model advises with verified evidence and separate spend when enabled (%s)',
  async (on) => {
    const { admin, project } = platform;
    const models = z
      .array(z.object({ name: z.string(), modelEntryId: z.string() }))
      .parse(await admin.read('GET', '/api/judges'));
    const modelEntryId = models.find((m) => m.name === 'mistral-5-nano')?.modelEntryId;
    await admin.ok(200, 'PUT', '/api/model-assignments/default_model', { modelEntryId });
    const address = await start({
      main: ['Suggestion evidence', 'Missing evidence'],
      baseline: 'Script tools',
      compared: ['Script comparison'],
      inspection: on ? { suggestFailureCauses: true } : {},
    });
    await waitForResults(address);
    const { plan } = await readExperiment(admin, address);
    const rows = experimentTrialsSchema.parse(
      await admin.read('GET', address + '/trials?config=' + String(plan.baselineId)),
    );
    const spend = spendReportSchema.parse(await admin.read('GET', address + '/results/spend'));
    if (on) expect(spend.failureSuggestions.actualUsd).toBeGreaterThan(0);
    else expect(spend.failureSuggestions.actualUsd).toBe(0);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      const read = await platform.readTrial(row.id);
      expect(read.category).toBe('unknown');
      expect(row.taskName).toBe(read.task.name);
      expect(row.configName).toBe(runConfigName('Script tools'));
      expect(row.suggestion).toEqual(read.suggestion);
      if (on && read.task.name === 'Suggestion evidence') {
        expect(read.suggestion).toMatchObject({
          category: 'wrong_tool',
          source: 'suggestion',
          evidence: [{ position: 5, quote: 'Reply with the total' }],
        });
        await admin.call('PUT', '/api/projects/' + project + '/trials/' + row.id + '/category', {
          category: read.suggestion?.category,
        });
        expect((await platform.readTrial(row.id)).category).toBe('wrong_tool');
      } else expect(read.suggestion).toBeNull();
    }
  },
);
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
    const rows = experimentTrialsSchema.parse(await admin.read('GET', address + '/trials'));
    const trials = await Promise.all(rows.map((t) => platform.readTrial(t.id)));
    if (retainedFiles !== 'every_changed_file') {
      const refused = await admin.ok(409, 'POST', address + '/score-versions', {
        reason: 'Regrade',
      });
      expect(JSON.stringify(refused)).toContain('retainedFiles: ' + retainedFiles);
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
  const budget = await admin.ok(200, 'GET', '/api/projects/' + platform.project + '/budget');
  expect(projectBudgetSchema.parse(budget).byPurpose.length).toBeGreaterThan(0);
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
    const rows = experimentTrialsSchema.parse(await admin.read('GET', address + '/trials'));
    return rows.find((t) => t.state === 'graded');
  });
  expect((await admin.call('GET', address + '/failures')).body).toMatchObject({ rows: [] });
  await admin.ok(201, 'POST', '/api/projects/' + project + '/trials/' + first.id + '/diagnoses', {
    cause: 'platform',
    note: 'Bad environment',
  });
  const results = await waitForResults(address);
  expect(results.revised).toBeNull();
  expect(results.countedAsFailures.comparisons[0]?.stopped_by).toEqual(
    expect.arrayContaining([expect.objectContaining({ rule: 'too_many_unscored', unscored: 1 })]),
  );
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
  await admin.ok(201, 'POST', taskItem + '/archive');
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
    await admin.read('GET', address + '/trials'),
  );
  if (!source || !second || !target) throw new Error('Missing trials');
  const root = '/api/projects/' + project + '/trials/';
  const diagnose = (id: string, cause: string, note: string) =>
    admin.call('POST', root + id + '/diagnoses', { cause, note });
  await diagnose(source.id, 'config', 'Raise the step budget');
  await diagnose(second.id, 'model', 'Try a different model');
  const path = root + target.id + '/suggestions';
  const read = async () => suggestionsSchema.parse(await admin.read('GET', path));
  const list = await read();
  const reject = list.find((s) => s.fix === 'Raise the step budget'),
    accept = list.find((s) => s.fix === 'Try a different model');
  if (!accept || !reject) throw new Error('Missing offers');
  expect(reject.basedOn).toEqual(
    expect.arrayContaining([expect.objectContaining({ trialId: source.id })]),
  );
  await admin.ok(201, 'POST', path + '/' + reject.id + '/reject', {
    reason: 'Budget was sufficient',
  });
  expect((await read()).filter((s) => s.id === reject.id)).toMatchObject([{ state: 'rejected' }]);
  expect((await platform.readTrial(target.id)).diagnoses).toEqual([]);
  await admin.ok(201, 'POST', path + '/' + accept.id + '/accept', { note: 'Confirmed' });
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

test('without Redis a cross-check leaves nothing behind, and its estimate starts it again', async () => {
  const { admin, project } = platform;
  const address = await start({ main: ['Recall 01, second model only'] });
  await waitForResults(address);
  const trials = experimentTrialsSchema.parse(await admin.read('GET', address + '/trials'));
  const failed = trials.find((t) => t.countsAs === 'failed');
  if (!failed) throw new Error('Missing failure');
  const root = '/api/projects/' + project;
  const path = root + '/trials/' + failed.id + '/cross-checks';
  const pairs = [await savedPair(admin, root, 'Second model')];
  const choice = { pairs, trialsPerConfig: 2 };
  const input = { ...choice, hypothesis: 'Another model may pass' };
  await admin.read('POST', path + '/estimate', choice);

  onTestFinished(async () => {
    await platform.compose('start', 'redis');
  });
  await platform.compose('stop', 'redis');
  expect(await admin.call('POST', path, input)).toMatchObject({
    status: 503,
    body: { notReachable: 'redis' },
  });
  expect((await platform.readTrial(failed.id)).crossChecks).toEqual([]);
  await platform.compose('start', 'redis');
  const redisIsReachable = async () => {
    const { dependencies } = statusSchema.parse(await admin.read('GET', '/api/status'));
    return dependencies.find(({ name }) => name === 'redis')?.reachable;
  };
  await expect.poll(redisIsReachable, { timeout: 20_000 }).toBe(true);

  const { id } = z.object({ id: z.string() }).parse(await admin.read('POST', path, input));
  const { rows } = crossCheckSchema.parse(await admin.read('GET', path + '/' + id));
  const members = rows.flatMap((row) => row.trials);
  expect(members).toHaveLength(2);
  for (const { trialId } of members)
    expect((await platform.waitForEnd(trialId)).result).toBe('passed');
});
