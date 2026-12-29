import { expect, test } from 'vitest';
import {
  admin,
  anyId,
  call,
  engineer,
  make,
  named,
  projects,
  read,
  sample,
} from './project-fixture.js';
test('an admin makes and renames a project, and only its members see it', async () => {
  const { id } = named.parse(await make(projects, { name: 'New team' }));
  expect(await call('PUT', projects + '/' + id, { name: 'Changed team' })).toMatchObject({
    id,
    name: 'Changed team',
  });
  expect(await read(projects)).toContainEqual(
    expect.objectContaining({ id, name: 'Changed team' }),
  );
  expect(
    named
      .array()
      .parse(await call('GET', projects, undefined, engineer))
      .map((p) => p.name),
  ).toEqual(['Sample project']);
  expect((await admin.call('POST', projects, { name: 'Changed team' })).status).toBe(409);
  expect((await admin.call('PUT', sample, { name: 'Changed team' })).status).toBe(409);
});
test('archive hides a project until restored, keeping its name reserved', async () => {
  const { id } = named.parse(await make(projects, { name: 'To archive' }));
  const path = projects + '/' + id;
  const archived = await make(path + '/archive', {});
  expect(archived).toMatchObject({
    id,
    archivedAt: anyId,
    archivedById: anyId,
  });
  expect(await read(projects)).not.toContainEqual(expect.objectContaining({ id }));
  expect(await read(projects + '?archived=true')).toContainEqual(archived);
  expect((await admin.call('POST', projects, { name: 'To archive' })).status).toBe(409);
  const restored = await make(path + '/restore', {});
  expect(restored).toMatchObject({ id, archivedAt: null, archivedById: null });
  expect(await read(projects)).toContainEqual(restored);
});

test('only an admin can delete an empty project, including its initial starter library', async () => {
  const name = 'Unused workspace';
  const { id } = named.parse(await make(projects, { name }));
  const root = projects + '/' + id;
  expect((await engineer.call('DELETE', root)).status).toBe(403);
  const set = named.parse(await make(root + '/task-sets', { name: 'Custom tasks' }));
  await make(root + '/items/task_set/' + set.id + '/archive', {});
  expect((await admin.call('DELETE', root)).status).toBe(409);
  expect(await read(root + '/harness-configs')).toHaveLength(4);
  await call('DELETE', root + '/items/task_set/' + set.id);
  await make(root + '/archive', {});
  await call('DELETE', root);
  expect((await admin.call('GET', root)).status).toBe(404);
  expect(named.parse(await make(projects, { name })).id).not.toBe(id);
  expect((await admin.call('DELETE', sample)).status).toBe(409);
});
