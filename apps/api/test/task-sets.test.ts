import { expect, test } from 'vitest';
import { z } from 'zod';
import { privateDraftSchema } from '../src/tasks/task.schema.js';
import { admin, call, make, named, projects, read, sample } from './project-fixture.js';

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
