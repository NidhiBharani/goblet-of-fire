import { afterAll, beforeAll, expect } from 'vitest';
import { z } from 'zod';
import { newPassword, startApi, type StartedApi, type Visitor } from './platform.js';

export const anyId: unknown = expect.any(String);
let api: StartedApi;
export let admin: Visitor;
export let engineer: Visitor;
export let sample: string;
export const named = z.object({ id: z.string(), name: z.string() });

beforeAll(async () => {
  api = await startApi({ TEST_ACCOUNTS_PASSWORD: newPassword() });
  ({ admin } = api);
  engineer = await api.signIn('engineer');
  sample = '/api/projects/' + api.projectId;
});

afterAll(() => api.stop());

export const call = (method: string, path: string, body?: unknown, visitor = admin) =>
  visitor.read(method, path, body);

export const projects = '/api/projects';
export const read = (path: string) => call('GET', path);
export const make = (path: string, body: unknown) => call('POST', path, body);
