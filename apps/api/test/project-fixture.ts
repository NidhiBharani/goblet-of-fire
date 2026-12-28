import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect } from 'vitest';
import { z } from 'zod';
import { newPassword, Platform, usePasswordLink, Visitor } from './platform.js';

export const anyId: unknown = expect.any(String);
let platform: Platform;
let app: NestExpressApplication;
export let admin: Visitor;
export let engineer: Visitor;
export let sample: string;
export const named = z.object({ id: z.string(), name: z.string() });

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

export async function call(method: string, path: string, body?: unknown, visitor = admin) {
  const answer = await visitor.call(method, path, body);
  expect(answer.status, JSON.stringify(answer.body)).toBeLessThan(300);
  return answer.body;
}

export const projects = '/api/projects';
export const read = (path: string) => call('GET', path);
export const make = (path: string, body: unknown) => call('POST', path, body);
