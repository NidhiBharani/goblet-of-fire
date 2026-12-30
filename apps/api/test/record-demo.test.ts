import { writeFile } from 'node:fs/promises';
import { test, expect } from 'vitest';
import { z } from 'zod';
import { recording, recordingPath } from '../src/platform/demo.js';
import { demoId, demoLabel } from '../src/platform/demo-id.js';
import { experimentTrialsSchema } from '../src/experiments/experiment.schema.js';
import { resultsSchema } from '../src/experiments/results.schema.js';
import { makeDraft, recallTasks } from './experiment-drafts.js';
import { WholePlatform } from './whole-platform.js';

test('record a real comparison for first start', async () => {
  const platform = await WholePlatform.start();
  try {
    const { admin, engineer, project } = platform;
    const address = await makeDraft(
      admin,
      project,
      {
        main: recallTasks(10),
      },
      demoLabel,
    );
    await admin.ok(202, 'POST', address + '/start', { seed: 7 });
    await platform.waitFor(
      'the results',
      async () => {
        const { state } = resultsSchema.parse(await admin.read('GET', address + '/results'));
        return state === 'worked out' ? true : undefined;
      },
      540,
      500,
    );
    const root = '/api/projects/' + project + '/';
    const path = address.slice(root.length);
    const pages: Record<string, unknown> = {};
    async function capture(key: string) {
      const page = await engineer.ok(200, 'GET', root + key);
      pages[key] = page;
      return page;
    }
    const trials = experimentTrialsSchema.parse(await capture(path + '/trials'));
    const failed = trials.find((t) => t.countsAs === 'failed');
    const passed = trials.find((t) => t.countsAs === 'passed');
    if (!failed || !passed) throw new Error('The comparison needs both outcomes.');
    const report = address + '/report';
    await admin.ok(200, 'PUT', report, {
      recommendation: 'Review the failed trial before choosing a config.',
      conclusion: 'The canned model varies its answer by model name.',
      notes: demoLabel,
      chosenTrialIds: [failed.id, passed.id],
    });
    await admin.ok(201, 'POST', report + '/publish');
    await capture('experiments');
    await capture('dashboard');
    const tasks = new Set(trials.map((t) => t.taskVersionId));
    for (const id of tasks) {
      const task = 'task-versions/' + id;
      await capture(task);
      // Nest sends an empty body for a task with no validation.
      pages[task + '/validation'] = (await capture(task + '/validation')) ?? null;
    }
    pages['task-versions'] = z
      .array(z.looseObject({ versionId: z.guid() }))
      .parse(await capture('task-versions'))
      .filter((v) => tasks.has(v.versionId));
    const calibration = path + '/statistical-calibration';
    await platform.waitFor('the statistical calibration', async () => {
      const { state } = z.object({ state: z.string() }).parse(await capture(calibration));
      return state === 'waiting' ? undefined : true;
    });
    expect(pages[calibration]).toMatchObject({ state: 'worked_out' });
    for (const suffix of [
      '',
      '/config-versions',
      '/validity',
      '/score-versions',
      '/results',
      '/results/spend',
      '/results/tasks',
      '/run-events',
      '/progress',
      '/report',
      '/report/versions/1',
      '/failures',
    ])
      await capture(path + suffix);
    for (const t of trials) await capture('trials/' + t.id);
    const { runs } = z
      .object({ runs: z.array(z.object({ id: z.guid() })) })
      .parse(await capture('runs'));
    for (const r of runs) await capture('runs/' + r.id);
    const output = recording.parse(JSON.parse(JSON.stringify(pages).replaceAll(project, demoId)));
    if (process.env.RECORD_DEMO === '1')
      await writeFile(recordingPath, JSON.stringify(output) + '\n');
  } finally {
    await platform.stop();
  }
}, 600000);
