import { configVersionListSchema } from '../src/configs/config.schema.js';
import { replayExport } from './replay-export.js';
import { expect, test } from 'vitest';
import { z } from 'zod';
import { experimentTrialsSchema } from '../src/experiments/experiment.schema.js';
import { snapshotSchema } from '../src/reports/report.schema.js';
import { versionContent } from '../src/tasks/task.schema.js';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { platform, readResults, start, waitFor, waitForResults } from './result-fixture.js';
import { saveVersion, accept } from './task-authoring.js';

test('review counts saved replies and saving leaves trial scores, results and recorded verdicts intact', async () => {
  const address = await makeDraft(
    platform.admin,
    platform.project,
    { main: ['Order total'] },
    '=Sum, "total"\nsecond line',
  );
  await platform.admin.ok(202, 'POST', address + '/start', { seed: 7 });
  const results = await waitForResults(address);
  const root = '/api/projects/' + platform.project + '/';
  const read = async (path: string) => (await platform.admin.call('GET', path)).body;
  const csv = z.string().parse(await read(address + '/export?format=csv'));
  expect(csv.split(`"'=Sum, ""total""\nsecond line",`)).toHaveLength(3);
  expect(csv).not.toContain('"=Sum');
  const trials = experimentTrialsSchema.parse(await read(address + '/trials'));
  for (const trial of trials) expect(csv).toContain(trial.id);
  expect(csv).toContain('configVersionId');
  expect(csv).toContain('taskSetVersionId');
  expect(csv).toContain('taskVersionNumber');
  expect(csv).toContain('judgeCostUsd');
  expect(csv).toContain('scores');
  const evidence = () => Promise.all(trials.map(({ id }) => platform.readTrial(id)));
  const before = await evidence();
  const { plan } = await readExperiment(platform.admin, address);
  const fromVersionId = plan.tasks[0]?.taskVersionId;
  const compared = plan.compared[0]?.configVersionId;
  if (!compared || !fromVersionId) throw new Error('Missing versions');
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
  const version = configVersionListSchema
    .parse(await read(address + '/config-versions'))
    .find((v) => v.versionId === compared);
  if (!version) throw new Error('Missing config');
  const { harnessConfigVersionId, harnessBuildId, harnessSettings } = version;
  const { configId } = z
    .object({ configId: z.guid() })
    .parse(await read(root + 'harness-config-versions/' + harnessConfigVersionId));
  await platform.admin.ok(201, 'POST', root + 'harness-configs/' + configId + '/versions', {
    baseVersionId: harnessConfigVersionId,
    harnessBuildId,
    settings: { ...harnessSettings, stepBudget: harnessSettings.stepBudget + 1 },
    reason: 'More steps',
  });
  const draft = z
    .object({ id: z.string(), content: z.record(z.string(), z.json()) })
    .parse(await platform.admin.read('POST', root + 'drafts', { kind: 'task', fromVersionId }));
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
  const saved = await platform.admin.ok(201, 'POST', path + '/save', {
    seenVersionId: fromVersionId,
    reason: 'Require the number alone',
  });
  expect(original).toMatchObject({ passRate: { value: 1 } });
  expect(await read(detail + '?scoring=current')).toMatchObject({ passRate: { value: 1 } });
  await accept(
    platform,
    root + 'task-versions/' + z.object({ versionId: z.guid() }).parse(saved).versionId,
  );
  expect(await read(detail + '?scoring=current')).toMatchObject({ passRate: { value: 0 } });
  expect(await read(detail + '?scoring=original')).toEqual(original);
  expect(await evidence()).toEqual(before);
  expect(await readResults(address)).toEqual(results);
});

test('a task correction regrades all saved replies and ends the task diagnosis', async () => {
  const { admin, project } = platform;
  const root = '/api/projects/' + project;
  const address = await start({ main: ['Wrong answer'] });
  const original = await waitForResults(address);
  const rows = experimentTrialsSchema.parse(await admin.read('GET', address + '/trials'));
  const first = rows[0];
  if (!first?.taskId) throw new Error('No trial');
  const path = root + '/trials/' + first.id;
  const before = await Promise.all(rows.map((t) => platform.readTrial(t.id)));
  await admin.ok(201, 'POST', path + '/diagnoses', {
    cause: 'task',
    note: 'Check needs correction',
  });
  expect((await platform.readTrial(first.id)).result).toBe('not_scored_task_fault');
  await waitFor('diagnosis on score version 1', async () => {
    const r = await readResults(address);
    return r.state === 'worked out' && r.revised?.why === 'Check needs correction'
      ? true
      : undefined;
  });
  const task = root + '/tasks/' + first.taskId;
  const draft = z.object({ content: versionContent }).parse(
    await admin.read('POST', root + '/drafts', {
      kind: 'task',
      fromVersionId: first.taskVersionId,
    }),
  );
  // The wrong check is on the task's only step, so the correction replaces it there.
  const content = {
    ...draft.content,
    steps: draft.content.steps.map((step) => ({
      ...step,
      reasoning: 'Allow near totals',
      answer: { finalAnswer: '41' },
      checks: [{ type: 'final_answer_contains', name: 'Near', expected: '41' }],
    })),
  };
  const { versionId, version } = await saveVersion(admin, task, content, first.taskVersionId);
  const versions = address + '/score-versions';
  await accept(platform, version);
  await admin.ok(201, 'POST', versions, {
    reason: 'Correct check',
    changes: [{ taskId: first.taskId, versionId }],
  });
  await waitFor('new score', async () => {
    const data = z.array(z.object({ state: z.string() })).parse(await admin.read('GET', versions));
    return data[1]?.state === 'completed' ? true : undefined;
  });
  await admin.ok(201, 'POST', versions + '/2/official');
  const recorded = '?scoring=recorded&scoreVersion=1';
  const rescored = '?scoring=recorded&scoreVersion=2';
  for (const [query, scoreVersion, result] of [
    [recorded, 1, 'failed_wrong_result'],
    [rescored, 2, 'passed'],
  ] as const) {
    const list = experimentTrialsSchema.parse(await admin.read('GET', address + '/trials' + query));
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
  await admin.ok(404, 'GET', path + '?scoreVersion=99');
  const exported = (await admin.call('GET', address + '/export?format=json')).body;
  expect(exported).toMatchObject({
    scoreVersion: 2,
    trials: rows.map(() => ({ result: 'passed', compared: { result: 'passed' } })),
  });
  await replayExport(exported);
  const earlier = (await admin.call('GET', address + '/export?format=json&scoring=original')).body;
  expect(earlier).toMatchObject({
    scoreVersion: 1,
    countedAsFailures: original.countedAsFailures,
    revisedAt: null,
    trials: rows.map(() => ({
      taskVersionId: first.taskVersionId,
      result: 'failed_wrong_result',
      scores: [{ number: 1, taskVersionId: first.taskVersionId }],
    })),
  });
  const report = (await admin.call('GET', address + '/report')).body;
  expect(report).toMatchObject({
    comparison: original.countedAsFailures,
    taskVersions: [{ versionId: first.taskVersionId }],
    results: { scoreVersion: 2, changes: [{ versionId }] },
  });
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

test('an earlier experiment whose only main task has no score is listed with 0 main tasks', async () => {
  const { admin, project } = platform;
  const first = await start({ main: ['Wrong answer'] });
  await waitForResults(first);
  const trials = experimentTrialsSchema.parse(await admin.read('GET', first + '/trials'));
  for (const { id } of trials) {
    await admin.ok(201, 'POST', '/api/projects/' + project + '/trials/' + id + '/diagnoses', {
      cause: 'platform',
      note: 'Fault ' + id,
    });
  }
  await waitFor('results without a scored trial', async () => {
    const r = await readResults(first);
    return r.state === 'worked out' &&
      r.revised?.countedAsFailures.comparisons.every((c) => c.main_tasks === null)
      ? true
      : undefined;
  });
  const second = await start({ main: ['Wrong answer'] });
  await waitForResults(second);
  const { earlierExperiments } = snapshotSchema
    .pick({ earlierExperiments: true })
    .strip()
    .parse(await admin.read('GET', second + '/report'));
  expect(earlierExperiments.find((e) => first.endsWith(e.id))?.verdicts).toMatchObject([
    { verdict: 'no_verdict', points: null, mainTasks: 0 },
  ]);
});
