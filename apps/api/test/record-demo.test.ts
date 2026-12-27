import { writeFile } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import { test, expect } from 'vitest';
import { z } from 'zod';
import { recording, recordingPath } from '../src/platform/demo.js';
import { demoId, demoLabel } from '../src/platform/demo-id.js';
import { experimentTrialsSchema } from '../src/experiments/experiment.schema.js';
import { resultsSchema } from '../src/experiments/results.schema.js';
import { makeDraft } from './experiment-drafts.js';
import { WholePlatform } from './whole-platform.js';

test.runIf(process.env.RECORD_DEMO === '1')(
  'record a real comparison for first start',
  async () => {
    const platform = await WholePlatform.start();
    try {
      const { admin, engineer, project } = platform;
      const address = await makeDraft(
        admin,
        project,
        {
          main: Array.from(
            { length: 10 },
            (_, i) => 'Recall ' + String(i + 1).padStart(2, '0') + ', second model only',
          ),
        },
        demoLabel,
      );
      expect((await admin.call('POST', address + '/start', { seed: 7 })).status).toBe(202);
      while (
        resultsSchema.parse((await admin.call('GET', address + '/results')).body).state !==
        'worked out'
      )
        await setTimeout(500);
      const root = '/api/projects/' + project + '/';
      const path = address.slice(root.length);
      const pages: Record<string, unknown> = {};
      async function capture(key: string) {
        const response = await engineer.call('GET', root + key);
        expect(response.status, key).toBe(200);
        pages[key] = response.body;
        return response.body;
      }
      const trials = experimentTrialsSchema.parse(await capture(path + '/trials'));
      const failed = trials.find((t) => t.countsAs === 'failed');
      const passed = trials.find((t) => t.countsAs === 'passed');
      if (!failed || !passed) throw new Error('The comparison needs both outcomes.');
      const report = address + '/report';
      expect(
        (
          await admin.call('PUT', report, {
            recommendation: 'Review the failed trial before choosing a config.',
            conclusion: 'The canned model varies its answer by model name.',
            notes: demoLabel,
            chosenTrialIds: [failed.id, passed.id],
          })
        ).status,
      ).toBe(200);
      expect((await admin.call('POST', report + '/publish')).status).toBe(201);
      await capture('experiments');
      await capture('dashboard');
      await capture('agents');
      const configs = new Set(trials.map((t) => t.configVersionId));
      const tasks = new Set(trials.map((t) => t.taskVersionId));
      for (const id of configs) await capture('config-versions/' + id);
      for (const id of tasks) {
        const task = 'task-versions/' + id;
        await capture(task);
        // Nest sends an empty body for a task with no validation.
        pages[task + '/validation'] = (await capture(task + '/validation')) ?? null;
      }
      for (const [key, ids] of [
        ['config-versions', configs],
        ['task-versions', tasks],
      ] as const) {
        pages[key] = z
          .array(z.looseObject({ versionId: z.guid() }))
          .parse(await capture(key))
          .filter((v) => ids.has(v.versionId));
      }
      const coverage = z
        .looseObject({ versions: z.array(z.looseObject({ versionId: z.guid() })) })
        .parse(await capture('config-coverage'));
      pages['config-coverage'] = {
        ...coverage,
        versions: coverage.versions.filter((v) => configs.has(v.versionId)),
      };
      const calibration = path + '/statistical-calibration';
      while (z.object({ state: z.string() }).parse(await capture(calibration)).state === 'waiting')
        await setTimeout(500);
      expect(pages[calibration]).toMatchObject({ state: 'worked_out' });
      for (const suffix of [
        '',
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
      await writeFile(recordingPath, JSON.stringify(output) + '\n');
    } finally {
      await platform.stop();
    }
  },
  600000,
);
