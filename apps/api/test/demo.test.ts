import { taskVersionListSchema, taskVersionSchema } from '../src/tasks/task.schema.js';
import { dashboardSchema } from '../src/reports/dashboard.schema.js';
import { coverageSchema } from '../src/configs/config.schema.js';
import { test, expect } from 'vitest';
import { Platform, newPassword, Visitor, usePasswordLink } from './platform.js';
import { projectListSchema } from '../src/projects/project.schema.js';
import {
  experimentListSchema,
  experimentSchema,
  experimentTrialsSchema,
} from '../src/experiments/experiment.schema.js';
import { resultsSchema, taskResultsSchema } from '../src/experiments/results.schema.js';
import { trialSchema } from '../src/trials/trial.schema.js';

test('first start without keys serves one read-only recorded verdict and trace across restarts', async () => {
  const platform = await Platform.start();
  const { app, origin } = await platform.startApi();
  try {
    const admin = new Visitor(origin);
    await usePasswordLink(admin, await platform.setUp({ samples: true }), newPassword());
    const demos = async () =>
      projectListSchema
        .parse((await admin.call('GET', '/api/projects')).body)
        .filter((p) => p.demo);
    const [project] = await demos();
    if (!project) throw new Error('Missing demo recording.');
    const root = '/api/projects/' + project.id;
    const get = async (path: string) => (await admin.call('GET', root + path)).body;
    const [experiment] = experimentListSchema.parse(await get('/experiments'));
    if (!experiment) throw new Error('Missing demo experiment.');
    expect(experiment.demo).toBe(true);
    expect(experiment.variable).toBe('Model');
    const coverage = coverageSchema.parse(await get('/config-coverage'));
    expect(coverage.versions.map((v) => v.settings.profiles.mode)).toEqual(['none', 'none']);
    const path = '/experiments/' + experiment.id;
    // The recording is older than some fields of the page, which has to open without them.
    expect(experimentSchema.parse(await get(path))).toMatchObject({ savedChecks: [] });
    const results = resultsSchema.parse(await get(path + '/results'));
    if (results.state !== 'worked out') throw new Error(results.state);
    expect(dashboardSchema.parse(await get('/dashboard'))).toMatchObject({
      deployments: [],
      latestVerdicts: [{ experimentId: experiment.id, verdict: 'better' }],
    });
    expect(await get(path + '/score-versions')).toMatchObject([{ number: 1, official: true }]);
    expect(await get(path + '/statistical-calibration')).toMatchObject({ state: 'worked_out' });
    expect(await get(path + '/validity')).toMatchObject({ settings: { scored: 20 } });
    expect(results.demo).toBe(true);
    expect(results.countedAsFailures.comparisons[0]?.verdict).toBe('better');
    expect(await get(path + '/report')).toMatchObject({ demo: true, state: 'published' });
    expect(await get('/runs')).toMatchObject({ demo: true });
    const failed = experimentTrialsSchema
      .parse(await get(path + '/trials'))
      .find((t) => t.countsAs === 'failed');
    if (!failed) throw new Error('Missing failed trial.');
    expect(await get('/agents')).toEqual([]);
    expect(failed.profileVersionId).toBeNull();
    expect(results.countedAsFailures.configs[0]?.groups).toMatchObject([
      { grouping: 'measure', group: 'memory', figures: { trials: 10 } },
    ]);
    const evidence = taskResultsSchema.parse(await get(path + '/results/tasks'));
    const taskTrials = evidence.find((task) => task.taskVersionId === failed.taskVersionId);
    expect(
      taskTrials?.configs.find((c) => c.configVersionId === failed.configVersionId)?.trials,
    ).toContainEqual(expect.objectContaining({ id: failed.id }));
    const trial = trialSchema.parse(await get('/trials/' + failed.id));
    expect(await get('/config-versions/' + trial.config.versionId)).toMatchObject(trial.config);
    const task = taskVersionSchema.parse(await get('/task-versions/' + trial.task.versionId));
    expect(task).toMatchObject({ ...trial.task, taskSetId: project.id });
    expect(taskVersionListSchema.parse(await get('/task-versions'))).toContainEqual(
      expect.objectContaining({ versionId: trial.task.versionId, taskSetId: project.id }),
    );
    expect(
      (await admin.call('GET', root + '/task-versions/' + trial.task.versionId + '/validation'))
        .status,
    ).toBe(200);
    expect(trial.demoSource).toContain('canned model');
    expect(trial.attempts[0]?.trace.length).toBeGreaterThan(0);
    expect((await admin.call('POST', root + '/experiments', { name: 'New' })).status).toBe(403);
    await platform.setUp({ samples: true });
    expect(await demos()).toEqual([project]);
  } finally {
    await app.close();
    await platform.stop();
  }
});
