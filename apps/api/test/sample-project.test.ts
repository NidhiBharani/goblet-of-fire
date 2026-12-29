import { configVersionListSchema } from '../src/configs/config.schema.js';
import { containsRow } from './contains-row.js';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { z } from 'zod';
import {
  taskListSchema,
  importPreviewSchema,
  taskVersionSchema,
  taskSetVersionSchema,
  privateDraftSchema,
} from '../src/tasks/task.schema.js';
import { newPassword, Platform, usePasswordLink, Visitor } from './platform.js';

test.each([false, true])('setup publishes the samples once, upgrade=%s', async (upgrade) => {
  const platform = await Platform.start();
  const { app, origin } = await platform.startApi();
  try {
    const admin = new Visitor(origin);
    await usePasswordLink(admin, await platform.setUp({ samples: !upgrade }), newPassword());
    const project =
      z
        .object({ projects: z.array(z.object({ id: z.string() })) })
        .parse((await admin.call('GET', '/api/session')).body).projects[0]?.id ?? '';
    const base = '/api/projects/' + project;
    const get = async (path: string) => (await admin.call('GET', base + path)).body;
    const list = async () => taskListSchema.parse(await get('/tasks?taskSetId=' + project));
    const original = await list();
    expect(original).toHaveLength(upgrade ? 1 : 32);
    if (upgrade) {
      const other = await admin.call('POST', base + '/task-sets', { name: 'Training' });
      const { id: taskSetId } = z.object({ id: z.guid() }).parse(other.body);
      const created = await admin.call('POST', base + '/tasks', {
        taskSetId,
        key: 'COD-01',
        name: 'My own exercise',
        tags: { focus: 'Training', measures: 'control' },
      });
      expect(created.status).toBe(201);
    }
    await platform.setUp({ samples: true });
    const tasks = await list();
    expect(tasks).toHaveLength(upgrade ? 33 : 32);
    expect(tasks).toEqual(expect.arrayContaining(original));
    const publications = await get('/task-sets/' + project + '/versions');
    const sets = taskSetVersionSchema.array().parse(publications);
    expect(sets).toHaveLength(upgrade ? 2 : 1);
    expect(sets[0]?.taskVersionIds.toSorted()).toEqual(tasks.map((t) => t.versionId).sort());
    const published = original[0];
    if (!published) throw new Error('Missing published sample');
    const item = '/items/task/' + published.taskId;
    const removed = await admin.call('DELETE', base + item);
    expect(removed.status).toBe(409);
    expect(removed.body).toMatchObject({
      dependents: containsRow({
        kind: 'task_set',
        id: sets.at(-1)?.id,
        openAt: base.slice(4) + '/tasks',
      }),
    });
    expect(await get('/items?show=unused')).not.toContainEqual(
      expect.objectContaining({ kind: 'task', id: published.taskId }),
    );
    expect(await get('/task-versions/' + published.versionId)).toMatchObject({
      versionId: published.versionId,
    });
    if (upgrade) {
      const all = taskListSchema.parse(await get('/tasks'));
      expect(all.filter((task) => task.key === 'COD-01')).toMatchObject([
        { name: 'My own exercise', hasMyDraft: true, number: 0 },
        { taskSetId: project, name: 'Fix a failing function', number: 1 },
      ]);
      return;
    }
    expect(await get('/model-configs')).toMatchObject([{ name: 'House model', number: 1 }]);
    expect(await get('/harness-configs')).toHaveLength(5);
    expect(await get('/profiles')).toEqual([]);
    expect(await get('/configs')).toEqual([]);
    const earlierFacts: Record<string, string[]> = {
      'COD-04': ['dune_', 'test_dry'],
      'COD-07': ['K7|'],
      'COD-08': ['QH/'],
      'FIL-05': ['thousands'],
      'FIL-07': ['Cedar branch accidentally'],
      'FIL-08': ['three purchases'],
      'BUS-03': ['137'],
      'BUS-07': ['12%', '$17'],
      'BUS-08': ['Inez Park', 'LP7'],
      'MIX-02': ['double tildes'],
      'MIX-03': ['NAR6', 'B19'],
      'MIX-04': ['D83'],
    };
    const table = readFileSync('../../docs/prd/sample-tasks.md', 'utf8')
      .split('\n')
      .filter((line) => /^\| [A-Z]{3}-\d\d /.test(line));
    expect(table).toHaveLength(32);
    for (const line of table) {
      const [, key, focus, name, , grader, measure, review, sessions] = line
        .split('|')
        .map((x) => x.trim());
      const row = tasks.find((t) => t.key === key);
      const mode =
        review === 'AI only'
          ? 'ai_only'
          : review === 'Human only'
            ? 'human_only'
            : review === 'No review'
              ? 'none'
              : 'ai_and_human';
      const state = key === 'BUS-08' ? 'not_reviewed' : 'accepted';
      expect(row).toMatchObject({
        name,
        taskSetId: project,
        agent: null,
        tags: { focus, measures: measure?.toLowerCase() },
        sessionCount: Number(sessions),
        reviewMode: mode,
        state,
        networkPolicy: 'no_internet',
        hasMyDraft: false,
      });
      const version = taskVersionSchema.parse(
        await get('/task-versions/' + (row?.versionId ?? '')),
      );
      expect(version.source).toBe('shipped');
      expect(version.review).toEqual({
        label: 'came with the platform',
        state,
        mode,
        dismissed: [],
      });
      expect(version.inUseVersionId).toBe(version.versionId);
      expect(version.steps).toHaveLength(Number(sessions));
      for (const [index, step] of version.steps.entries()) {
        expect(step.session).toBe(index + 1);
        if (index) expect(step.resetWorkspace).toBe(true);
        expect(step.checks.length + step.criteria.length).toBeGreaterThan(0);
        expect(step.answer?.finalAnswer || step.answer?.files.length).toBeTruthy();
      }
      const final = version.steps.at(-1);
      if (!final) throw new Error('Missing sample step');
      expect(final.reasoning.length).toBeGreaterThan(0);
      expect(Object.values(version.limits).every(Boolean)).toBe(true);
      const types = [
        ...final.checks.map((c) => c.type),
        ...(final.criteria.length ? ['rubric'] : []),
      ].map((t) =>
        t === 'final_answer_equals'
          ? 'exact match'
          : t === 'unit_tests'
            ? 'unit tests'
            : t === 'rubric'
              ? 'rubric'
              : 'file check',
      );
      expect([...new Set(types)].sort()).toEqual(grader?.toLowerCase().split(', ').sort());
      const visible = JSON.stringify([version.sessions.at(-1), version.startingFiles]);
      if (version.sessionCount > 1) {
        const facts = earlierFacts[version.key] ?? [];
        expect(facts.length).toBeGreaterThan(0);
        for (const fact of facts) {
          expect(JSON.stringify(version.sessions.slice(0, -1))).toContain(fact);
          expect(visible).not.toContain(fact);
        }
      }
      for (const check of final.checks)
        if (check.type === 'final_answer_equals')
          expect(version.sessions.at(-1)?.prompt).not.toContain(z.string().parse(check.expected));
      if (final.criteria.length) {
        expect(final.answer?.goodReplies.length).toBeGreaterThan(0);
        expect(final.answer?.badReplies.length).toBeGreaterThan(0);
      }
    }
    expect(tasks.filter((t) => t.graderTypes.includes('rubric'))).toHaveLength(10);
    for (const [measure, count] of Object.entries({ memory: 12, skill: 4, control: 16 }))
      expect(tasks.filter((t) => t.tags.measures === measure)).toHaveLength(count);
    const sample = tasks.find((t) => t.key === 'BUS-07');
    const draft = '/tasks/' + (sample?.taskId ?? '') + '/draft';
    const version = '/task-versions/' + (sample?.versionId ?? '');
    const before = await get(version);
    const saved = privateDraftSchema.parse(
      (await admin.call('POST', base + draft, { fromVersionId: sample?.versionId })).body,
    );
    expect(saved.source).toBe('written');
    await admin.call('PUT', base + draft, { ...saved.content, reasoning: 'Private change' });
    expect(await get(draft)).toMatchObject({ content: { reasoning: 'Private change' } });
    expect(await get(version)).toMatchObject({
      ...taskVersionSchema.parse(before),
      hasMyDraft: true,
    });
    const path = base + '/task-imports/shipped?taskSetId=' + project;
    const preview = importPreviewSchema.parse((await admin.call('POST', path)).body);
    expect(preview.items.filter((item) => item.hasDraft)).toMatchObject([
      { key: 'BUS-07', action: 'update' },
    ]);
    expect(await get(draft)).toMatchObject({ content: { reasoning: 'Private change' } });
    const imported = privateDraftSchema
      .array()
      .parse((await admin.call('POST', path + '&confirm=' + preview.token)).body);
    expect(imported).toHaveLength(32);
    const excel = await fetch(origin + base + '/task-imports/workbook?taskSetId=' + project, {
      headers: { cookie: admin.cookie },
    });
    expect(excel.status).toBe(200);
    const book = new FormData();
    book.append('file', await excel.blob(), 'samples.xlsx');
    const destination = base + '/task-imports?taskSetId=' + project;
    const previewExcel = await admin.upload(destination, book);
    expect(previewExcel.status, JSON.stringify(previewExcel.body)).toBe(201);
    const { token } = importPreviewSchema.parse(previewExcel.body);
    const restored = privateDraftSchema
      .array()
      .parse((await admin.upload(destination + '&confirm=' + token, book)).body);
    expect(restored).toHaveLength(32);
    for (const { taskId, content } of imported)
      expect(restored.find((d) => d.taskId === taskId)?.content).toMatchObject(content);
    expect(await get('/task-sets/' + project + '/versions')).toEqual(publications);
    expect(await get(version)).toMatchObject({
      ...taskVersionSchema.parse(before),
      hasMyDraft: true,
    });
    expect(imported.map((d) => d.basedOnVersionId).sort()).toEqual(
      tasks.map((t) => t.versionId).sort(),
    );
  } finally {
    await app.close();
    await platform.stop();
  }
});

test('fresh setup and new projects can author only the two independent configs', async () => {
  const platform = await Platform.start();
  const { app, origin } = await platform.startApi();
  try {
    const admin = new Visitor(origin);
    await usePasswordLink(admin, await platform.setUp({ samples: true }), newPassword());
    const projects = '/api/projects';
    const id = z.object({ id: z.guid() });
    const sample = id
      .extend({ name: z.string() })
      .array()
      .parse((await admin.call('GET', projects)).body)
      .find((p) => p.name === 'Sample project');
    if (!sample) throw new Error('Missing sample project');
    const empty = id.parse((await admin.call('POST', projects, { name: 'New project' })).body);
    const [entry] = id
      .extend({ currentVersion: id })
      .array()
      .parse((await admin.call('GET', '/api/model-entries')).body);
    const [build] = id
      .extend({ name: z.string() })
      .array()
      .parse((await admin.call('GET', '/api/harness-builds')).body);
    if (!entry || !build) throw new Error('Missing setup model or harness');
    const reason = 'Review orders';
    const name = 'Review';
    const instructions = 'Check the receipt.';
    const version = z.object({ versionId: z.guid() });
    for (const project of [sample, empty]) {
      const root = projects + '/' + project.id;
      const post = (path: string, body: object) => admin.call('POST', root + path, body);
      const retired = async () => {
        expect(
          await post('/configs', {
            name,
            reason,
            harnessBuildId: build.id,
            modelEntryId: entry.id,
          }),
        ).toMatchObject({ status: 410 });
        expect(
          await post('/profiles', { name, reason, harnessName: build.name, instructions }),
        ).toMatchObject({ status: 410 });
        expect(
          await post('/profiles', { name, reason, harnessName: build.name, starter: 'Coding' }),
        ).toMatchObject({ status: 410 });
        for (const path of ['/configs', '/config-versions', '/profiles'])
          expect(await admin.call('GET', root + path)).toMatchObject({ status: 200, body: [] });
      };
      await retired();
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
        (await admin.call('GET', root + experiment + '/config-versions')).body,
      );
      const [snapshot] = snapshots;
      if (!snapshot) throw new Error('Missing private snapshot');
      expect(snapshots).toHaveLength(2);
      expect(
        await post('/configs/' + snapshot.configId + '/versions', {
          configVersionId: snapshot.versionId,
          harnessBuildId: snapshot.harnessBuildId,
          modelEntryId: snapshot.modelEntryId,
          settings: { ...snapshot.settings, stepBudget: 999 },
          reason,
        }),
      ).toMatchObject({ status: 404 });
      for (const kind of ['config', 'profile']) {
        expect(await post('/drafts', { kind, fromVersionId: snapshot.versionId })).toMatchObject({
          status: 400,
        });
      }
      expect((await admin.call('GET', root + experiment + '/config-versions')).body).toEqual(
        snapshots,
      );
      await retired();
    }
  } finally {
    await app.close();
    await platform.stop();
  }
});
