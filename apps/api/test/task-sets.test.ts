import { channelPair } from './channel-pair.js';
import { expect, test } from 'vitest';
import { z } from 'zod';
import { privateDraftSchema } from '../src/tasks/task.schema.js';
import { admin, call, engineer, make, named, projects, read, sample } from './project-fixture.js';

const task = {
  key: 'TOTAL',
  name: 'Calculate total',
  tags: { focus: 'Arithmetic', measures: 'control' },
};
test('the first draft belongs to the chosen project set and its human author', async () => {
  const { id } = named.parse(await make(projects, { name: 'Shop' }));
  const base = projects + '/' + id;
  const { account } = z.object({ account: named }).parse(await read('/api/session'));
  const sets = base + '/task-sets';
  const tasks = base + '/tasks';
  const { id: taskSetId } = named.parse(await make(sets, { name: 'Refunds' }));
  expect((await admin.call('POST', tasks, task)).status).toBe(400);
  expect((await admin.call('POST', sample + '/tasks', { ...task, taskSetId })).status).toBe(404);
  const draft = privateDraftSchema.parse(await make(tasks, { ...task, taskSetId }));
  expect(await read(sets + '/' + taskSetId + '/changes')).toMatchObject({
    blocked: [draft.taskId],
    taskVersionIds: [],
  });
  expect(
    (await admin.call('POST', sets + '/' + taskSetId + '/versions', { note: 'Draft only' })).status,
  ).toBe(409);
  const other = privateDraftSchema.parse(await make(tasks, { ...task, taskSetId: id }));
  expect(await read(sets)).toMatchObject([
    { id, name: 'Project tasks', taskIds: [other.taskId] },
    { id: taskSetId, taskIds: [draft.taskId] },
  ]);
  expect(await read(tasks + '?taskSetId=' + taskSetId)).toMatchObject([
    { ...task, taskId: draft.taskId, taskSetId, agent: null, ownerId: account.id },
  ]);
  expect((await admin.call('POST', tasks, { ...task, taskSetId })).status).toBe(409);
  const tags = { focus: 'Refunds', measures: 'skill' };
  await call('PATCH', tasks + '/' + draft.taskId, { tags });
  expect(await read(tasks + '?focus=Refunds&measures=skill')).toMatchObject([{ tags, taskSetId }]);
  expect(await read(tasks + '?focus=Refunds&measures=control')).toEqual([]);
  expect((await admin.call('PATCH', tasks + '/' + draft.taskId, { taskSetId: id })).status).toBe(
    400,
  );
});

test('copying a selected task version starts an independent private draft in another set', async () => {
  const { id } = named.parse(await make(projects, { name: 'Copies' }));
  const base = projects + '/' + id;
  const tasks = base + '/tasks';
  const { taskId } = privateDraftSchema.parse(await make(tasks, { ...task, taskSetId: id }));
  const path = tasks + '/' + taskId;
  const content = {
    steps: [
      {
        prompt: 'Read the file',
        session: 1,
        answer: { finalAnswer: 'Read' },
        checks: [{ type: 'final_answer_equals', name: 'Read', expected: 'Read' }],
      },
      {
        prompt: 'Give the total',
        session: 1,
        resetWorkspace: true,
        weight: 2,
        required: true,
        stopOnFailure: true,
        limits: { steps: 3, tokens: 800 },
        files: [{ path: 'notes', content: 'add' }],
        answer: { finalAnswer: '5' },
        checks: [{ type: 'final_answer_equals', name: 'Total', expected: '5' }],
      },
    ],
    taskWeight: 3,
    overallPassMark: 75,
    startingFiles: [{ path: 'bill.txt', content: '2 + 3' }],
    answer: { finalAnswer: '5' },
    checks: [{ type: 'final_answer_equals', name: 'Total', expected: '5' }],
    scoring: { rule: 'all_must_pass' },
  };
  const saved = z.object({ versionId: z.guid() });
  await call('PUT', path + '/draft', content);
  const first = saved.parse(
    await make(path + '/versions', { basedOnVersionId: null, note: 'First' }),
  );
  await call('PUT', path + '/draft', {
    ...content,
    steps: [{ ...content.steps[0], prompt: 'Changed' }],
  });
  await make(path + '/versions', { basedOnVersionId: first.versionId, note: 'Second' });
  const copy = base + '/task-versions/' + first.versionId + '/copy';
  const { id: taskSetId } = named.parse(await make(base + '/task-sets', { name: 'Trials' }));
  const destination = { projectId: id, taskSetId };
  const draft = privateDraftSchema.parse(await make(copy, destination));
  expect(draft.taskId).not.toBe(taskId);
  expect(draft).toMatchObject({ basedOnVersionId: null, content });
  expect((await admin.call('POST', copy, destination)).status).toBe(409);
  expect(await read(tasks + '?taskSetId=' + taskSetId)).toMatchObject([
    { ...task, taskId: draft.taskId, state: 'draft', number: 0, inUseVersionId: null },
  ]);
  const target = tasks + '/' + draft.taskId;
  await call('PUT', target + '/draft', {
    ...draft.content,
    steps: [{ ...content.steps[0], prompt: 'Independent' }],
  });
  await make(target + '/versions', { basedOnVersionId: null, note: 'Independent' });
  expect(await read(target + '/versions')).toMatchObject([
    { number: 1, startedFromId: null, runs: [], state: 'draft', question: 'Independent' },
  ]);
  expect(await read(path + '/versions')).toMatchObject([
    { number: 2, question: 'Changed' },
    { number: 1, ...content },
  ]);
});

test('a project copy uses the destination set and never strands an archived task', async () => {
  const { id } = named.parse(await make(projects, { name: 'Another project' }));
  const base = projects + '/' + id;
  const { id: taskSetId } = named.parse(await make(base + '/task-sets', { name: 'Orders' }));
  const original = z
    .object({ taskId: z.guid(), versionId: z.guid() })
    .array()
    .parse(await read(sample + '/tasks'))
    .find((t) => t.versionId);
  if (!original) throw new Error('Missing sample version');
  const path = sample + '/task-versions/' + original.versionId + '/copy';
  const destination = { projectId: id, taskSetId };
  const items = base + '/items/';
  const set = items + 'task_set/' + taskSetId;
  expect(
    (await admin.call('POST', path, { ...destination, projectId: sample.split('/').at(-1) }))
      .status,
  ).toBe(404);
  expect(await read(base + '/tasks')).toEqual([]);
  const { taskId } = privateDraftSchema.parse(await make(path, destination));
  const item = items + 'task/' + taskId;
  expect(await read(base + '/tasks')).toMatchObject([
    { taskId, taskSetId, number: 0, state: 'draft' },
  ]);
  expect((await admin.call('DELETE', set)).status).toBe(409);
  expect((await admin.call('POST', set + '/archive')).status).toBe(409);
  await make(item + '/archive', {});
  await make(set + '/archive', {});
  expect(await read(base + '/task-sets')).toMatchObject([{ id, name: 'Project tasks' }]);
  expect((await admin.call('POST', item + '/restore')).status).toBe(409);
  expect((await admin.call('POST', path, { ...destination, key: 'NEXT' })).status).toBe(404);
  expect((await admin.call('DELETE', set)).status).toBe(409);
  await make(set + '/restore', {});
  await make(item + '/restore', {});
  expect(await read(base + '/tasks')).toMatchObject([{ taskId, taskSetId }]);
  await call('DELETE', item);
  await call('DELETE', set);
  expect((await admin.call('DELETE', items + 'task_set/' + id)).status).toBe(404);
  expect(await read(sample + '/task-versions/' + original.versionId)).toMatchObject(original);
});

test('a step needs its own assessment, reference, ordered session and isolated memory workspace', async () => {
  const { id } = named.parse(await make(projects, { name: 'Memory' }));
  const tasks = projects + '/' + id + '/tasks';
  const { taskId } = privateDraftSchema.parse(
    await make(tasks, { ...task, taskSetId: id, tags: { ...task.tags, measures: 'memory' } }),
  );
  const path = tasks + '/' + taskId;
  const step = {
    prompt: 'Remember blue',
    checks: [{ name: 'Color', type: 'final_answer_equals', expected: 'blue' }],
    answer: { finalAnswer: 'blue' },
  };
  const save = async (next: object) => {
    await call('PUT', path + '/draft', {
      steps: [step, { ...step, prompt: 'Recall the color', ...next }],
    });
    return admin.call('POST', path + '/versions', { basedOnVersionId: null, note: 'Color' });
  };
  for (const [field, change] of Object.entries({
    checks: { checks: [] },
    answer: { answer: { finalAnswer: '  ' } },
    session: { session: 3, resetWorkspace: true },
    resetWorkspace: { session: 2 },
    'answer.files': { answer: { removedFiles: ['../outside'] } },
  })) {
    const response = await save(change);
    expect(response.status).toBe(422);
    const { problems } = z
      .object({ problems: z.array(z.object({ field: z.string() })) })
      .parse(response.body);
    expect(problems).toContainEqual({ field: 'steps.1.' + field });
  }
  expect(await save({ session: 2, resetWorkspace: true })).toMatchObject({
    status: 201,
    body: {
      sessionCount: 2,
      checks: [],
      taskWeight: 1,
      overallPassMark: 100,
      steps: [{ weight: 1, required: false, stopOnFailure: false }, { session: 2 }],
    },
  });
});

test('step-only edits change the matching version parts and hide references in the trail', async () => {
  const tasks = sample + '/tasks';
  const { taskId } = privateDraftSchema.parse(
    await make(tasks, { ...task, key: 'STEP-TRAIL', taskSetId: sample.split('/').at(-1) }),
  );
  const path = tasks + '/' + taskId;
  const step = {
    prompt: 'Give a color',
    answer: { finalAnswer: 'private blue' },
    criteria: [{ id: 'color', text: 'A color', passExample: 'private example' }],
    checks: [
      {
        type: 'unit_tests',
        name: 'valid',
        command: 'pytest',
        test_files: [{ path: 'test.py', content: 'private test' }],
      },
    ],
  };
  const save = async (basedOnVersionId: string | null, edit: object) => {
    await call('PUT', path + '/draft', { steps: [{ ...step, ...edit }] });
    return z
      .object({
        versionId: z.guid(),
        contentHash: z.string(),
        partHashes: z.record(z.string(), z.string()),
      })
      .parse(await make(path + '/versions', { basedOnVersionId, note: 'Color' }));
  };
  const original = await save(null, {});
  const updated = await save(original.versionId, { weight: 3, stopOnFailure: true });
  expect(updated.contentHash).not.toBe(original.contentHash);
  expect(updated.partHashes.checks).not.toBe(original.partHashes.checks);
  expect(updated.partHashes.question).toBe(original.partHashes.question);
  const changed = await save(updated.versionId, { files: [{ path: 'note', content: 'Use blue' }] });
  expect(changed.partHashes.question).not.toBe(original.partHashes.question);
  const history = await call('GET', path + '/versions', undefined, engineer);
  expect(history).toMatchObject([
    { effect: { kind: 'rerun_task' } },
    { effect: { kind: 'rescore', free: true } },
    { answersHidden: true },
  ]);
  expect(JSON.stringify(history)).not.toContain('private');
  expect(JSON.stringify(await read(path + '/versions'))).toContain('private test');
});

test('disabled tasks remain readable but cannot be started by a saved version ID', async () => {
  const [first] = z
    .array(z.object({ taskId: z.guid(), versionId: z.guid() }))
    .parse(await read(sample + '/tasks'));
  if (!first) throw new Error('Missing sample task');
  const { pair } = await channelPair(admin, sample, 'Single trial');
  const item = sample + '/items/task/' + first.taskId;
  expect((await engineer.call('PUT', item + '/name', { name: 'Other name' })).status).toBe(403);
  await call('PUT', item + '/availability', { disabled: true });
  try {
    expect(await read(sample + '/task-versions/' + first.versionId)).toMatchObject({
      disabled: true,
    });
    expect(
      (await admin.call('POST', sample + '/trials', { taskVersionId: first.versionId, ...pair }))
        .status,
    ).toBe(404);
  } finally {
    await call('PUT', item + '/availability', { disabled: false });
  }
});
