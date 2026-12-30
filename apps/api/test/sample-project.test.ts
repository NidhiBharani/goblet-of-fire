import { configVersionListSchema } from '../src/configs/config.schema.js';
import { containsRow } from './contains-row.js';
import { expect, test } from 'vitest';
import { z } from 'zod';
import {
  taskListSchema,
  taskSetVersionSchema,
  privateDraftSchema,
} from '../src/tasks/task.schema.js';
import { startApi } from './platform.js';

test('normal setup starts with an empty task set and never publishes tasks on restart', async () => {
  const api = await startApi({}, { samples: true });
  try {
    const { admin, projectId: project } = api;
    const base = '/api/projects/' + project;
    const get = async (path: string) => (await admin.call('GET', base + path)).body;
    for (let i = 0; i < 2; i++) {
      if (i) await api.platform.setUp({ samples: true });
      expect(await get('/tasks')).toEqual([]);
      expect(await get('/task-sets/' + project + '/versions')).toEqual([]);
    }
    expect(await get('/model-configs')).toMatchObject([
      { name: 'House model', model: 'gpt-6-luna', number: 1 },
      { name: 'Mistral 5 Nano', model: 'mistral-5-nano', number: 1 },
    ]);
    expect(await get('/harness-configs')).toHaveLength(5);
  } finally {
    await api.stop();
  }
});

test('setup preserves existing publications, edited drafts and deletion protections', async () => {
  // The test fixture supplies one published version, as a used installation would.
  const api = await startApi();
  try {
    const { admin, projectId: project } = api;
    const base = '/api/projects/' + project;
    const get = async (path: string) => (await admin.call('GET', base + path)).body;
    const [task] = taskListSchema.parse(await get('/tasks'));
    if (!task) throw new Error('Missing test fixture');
    const versions = '/task-sets/' + project + '/versions';
    const publications = await get(versions);
    const published = taskSetVersionSchema.array().parse(publications);
    expect(published).toMatchObject([{ taskVersionIds: [task.versionId] }]);
    const draft = '/tasks/' + task.taskId + '/draft';
    const saved = privateDraftSchema.parse(
      await admin.read('POST', base + draft, { fromVersionId: task.versionId }),
    );
    const change = { ...saved.content, reasoning: 'Private change' };
    await admin.ok(200, 'PUT', base + draft, change);
    const before = await get('/task-versions/' + task.versionId);
    const original = await get('/tasks');
    await api.platform.setUp({ samples: true });
    expect(await get('/tasks')).toEqual(original);
    expect(await get(versions)).toEqual(publications);
    expect(await get(draft)).toMatchObject({ source: 'written', content: change });
    expect(await get('/task-versions/' + task.versionId)).toEqual(before);
    expect(await admin.call('DELETE', base + '/items/task/' + task.taskId)).toMatchObject({
      status: 409,
      body: {
        dependents: containsRow({
          kind: 'task_set',
          id: published[0]?.id,
          openAt: base.slice(4) + '/tasks',
        }),
      },
    });
    expect(await get('/items?show=unused')).not.toContainEqual(
      expect.objectContaining({ kind: 'task', id: task.taskId }),
    );
  } finally {
    await api.stop();
  }
});

test('fresh setup and new projects can author the two independent configs', async () => {
  const api = await startApi({}, { samples: true });
  try {
    const { admin } = api;
    const projects = '/api/projects';
    const id = z.object({ id: z.guid() });
    const sample = id
      .extend({ name: z.string() })
      .array()
      .parse(await admin.read('GET', projects))
      .find((p) => p.name === 'Sample project');
    if (!sample) throw new Error('Missing sample project');
    const empty = id.parse(await admin.read('POST', projects, { name: 'New project' }));
    const [entry] = id
      .extend({ currentVersion: id })
      .array()
      .parse(await admin.read('GET', '/api/model-entries'));
    const [build] = id
      .extend({ name: z.string() })
      .array()
      .parse(await admin.read('GET', '/api/harness-builds'));
    if (!entry || !build) throw new Error('Missing setup model or harness');
    const reason = 'Review orders';
    const name = 'Review';
    const instructions = 'Check the receipt.';
    const version = z.object({ versionId: z.guid() });
    for (const project of [sample, empty]) {
      const root = projects + '/' + project.id;
      const post = (path: string, body: object) => admin.call('POST', root + path, body);
      const model = version.parse(
        (
          await post('/model-configs', {
            name,
            reason,
            modelEntryVersionId: entry.currentVersion.id,
          })
        ).body,
      );
      const harness = version.parse(
        (
          await post('/harness-configs', {
            name,
            reason,
            harnessBuildId: build.id,
            settings: { instructions },
          })
        ).body,
      );
      const draft = id.parse((await post('/experiments', { name })).body);
      const experiment = '/experiments/' + draft.id;
      const matrix = await post(experiment + '/matrix', {
        modelConfigVersionIds: [model.versionId],
        harnessConfigVersionIds: [harness.versionId],
        settings: { stepBudget: [5, 10] },
      });
      expect(matrix).toMatchObject({ status: 201, body: { runs: 2 } });
      const snapshots = configVersionListSchema.parse(
        await admin.read('GET', root + experiment + '/config-versions'),
      );
      const [snapshot] = snapshots;
      if (!snapshot) throw new Error('Missing private snapshot');
      expect(snapshots).toHaveLength(2);
      expect(
        await post('/drafts', { kind: 'config', fromVersionId: snapshot.versionId }),
      ).toMatchObject({ status: 400 });
      expect((await admin.call('GET', root + experiment + '/config-versions')).body).toEqual(
        snapshots,
      );
    }
  } finally {
    await api.stop();
  }
});
