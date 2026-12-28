import { containsRow } from './contains-row.js';
import { dashboardSchema } from '../src/reports/dashboard.schema.js';
import { replayExport } from './replay-export.js';
import { expect, test } from 'vitest';
import { z } from 'zod';
import { experimentTrialsSchema } from '../src/experiments/experiment.schema.js';
import { readExperiment } from './experiment-drafts.js';
import { platform, listed, start, waitForResults, recall } from './result-fixture.js';

test('publication preserves the planned comparisons, run history and first version', async () => {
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

  const { countedAsFailures, leftOut } = await waitForResults(address);
  const { plan } = await readExperiment(platform.admin, address);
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
    agents: [],
    taskVersions: plan.tasks.map(({ taskVersionId }) => ({
      versionId: taskVersionId,
      configs: [plan.baselineId, ...plan.compared.map((v) => v.configVersionId)].map(
        (configVersionId) => ({ configVersionId, profile: null }),
      ),
    })),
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
    a: {
      taskSet: { id: plan.taskSetVersionId },
      taskVersions: plan.tasks.map(() => ({ profile: null })),
    },
    b: {
      taskSet: { id: plan.taskSetVersionId },
      taskVersions: plan.tasks.map(() => ({ profile: null })),
    },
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
  const dashboard = dashboardSchema.parse(
    await get('/api/projects/' + platform.project + '/dashboard'),
  );
  expect(dashboard.latestVerdicts).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ interval: countedAsFailures.comparisons[0]?.main_tasks?.interval }),
    ]),
  );
});
