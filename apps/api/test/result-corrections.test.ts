import { configVersionSchema } from '../src/configs/config.schema.js';
import { replayExport } from './replay-export.js';
import { expect, test } from 'vitest';
import { z } from 'zod';
import { experimentTrialsSchema } from '../src/experiments/experiment.schema.js';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { platform, readResults, start, waitFor, waitForResults, nth } from './result-fixture.js';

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
  expect(csv).toContain('taskSetVersionId');
  expect(csv).toContain('taskVersionNumber');
  expect(csv).toContain('profileVersionNumber');
  expect(csv).toContain('"No profile"');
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
