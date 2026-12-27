import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { newPassword, Platform, usePasswordLink, Visitor } from './platform.js';

let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;
let engineer: Visitor;
let sample: string;
const named = z.object({ id: z.string(), name: z.string() });

beforeAll(async () => {
  const password = newPassword();
  platform = await Platform.start({ TEST_ACCOUNTS_PASSWORD: password });
  const started = await platform.startApi();
  ({ app } = started);
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
  engineer = new Visitor(started.origin);
  await engineer.signIn('engineer@test.example', password);
  const { projects } = z
    .object({ projects: named.array() })
    .parse((await engineer.call('GET', '/api/session')).body);
  sample = '/api/projects/' + (projects[0]?.id ?? '');
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

async function call(method: string, path: string, body?: unknown, visitor = admin) {
  const answer = await visitor.call(method, path, body);
  expect(answer.status, JSON.stringify(answer.body)).toBeLessThan(300);
  return answer.body;
}

const projects = '/api/projects';
const read = (path: string) => call('GET', path);
const make = (path: string, body: unknown) => call('POST', path, body);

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
    archivedAt: expect.any(String),
    archivedById: expect.any(String),
  });
  expect(await read(projects)).not.toContainEqual(expect.objectContaining({ id }));
  expect(await read(projects + '?archived=true')).toContainEqual(archived);
  expect((await admin.call('POST', projects, { name: 'To archive' })).status).toBe(409);
  const restored = await make(path + '/restore', {});
  expect(restored).toMatchObject({ id, archivedAt: null, archivedById: null });
  expect(await read(projects)).toContainEqual(restored);
});
