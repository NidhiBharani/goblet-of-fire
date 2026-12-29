import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { httpClient, type Call } from '../src/mcp/client.js';
import { current, digest, draftPath } from '../src/mcp/rubrics.js';
import { privateDraftSchema } from '../src/tasks/task.schema.js';
import { newPassword, Platform, sampleProject, usePasswordLink, Visitor } from './platform.js';

let platform: Platform;
let app: NestExpressApplication;
let caller: Visitor;
let call: Call;
let project: string;
beforeAll(async () => {
  platform = await Platform.start();
  const started = await platform.startApi();
  app = started.app;
  caller = new Visitor(started.origin);
  await usePasswordLink(caller, await platform.setUp(), newPassword());
  project = await sampleProject(caller);
  const api = httpClient(new URL(started.origin), caller.cookie.replace(/^goblet_session=/, ''));
  call = (method, path, body, revision) =>
    api(method, '/projects/' + project + path, body, revision);
});
afterAll(async () => {
  await app.close();
  await platform.stop();
});

const content = {
  steps: [
    {
      prompt: 'Give the total.',
      answer: { finalAnswer: '42' },
      checks: [{ type: 'final_answer_equals', name: 'Total', expected: '42' }],
    },
  ],
};
async function task(key: string) {
  const { taskId } = privateDraftSchema.parse(
    await call('POST', '/tasks', {
      key,
      name: key,
      taskSetId: project,
      tags: { focus: 'Arithmetic', measures: 'control' },
    }),
  );
  const path = draftPath(taskId);
  const versions = '/tasks/' + taskId + '/versions';
  const draft = privateDraftSchema.parse(await call('PUT', path, content));
  return { taskId, path, versions, revision: digest(draft) };
}

test('a browser edit after the last read blocks stale MCP edit, save and discard', async () => {
  const { taskId, path, versions, revision } = await task('BROWSER');
  const changed = { ...content, reasoning: 'Edited in the browser.' };
  expect((await caller.call('PUT', '/api/projects/' + project + path, changed)).status).toBe(200);
  await expect(call('PUT', path, content, revision)).rejects.toThrow('HTTP 412');
  await expect(
    call('POST', versions, { note: 'Old draft', basedOnVersionId: null }, revision),
  ).rejects.toThrow('HTTP 412');
  await expect(call('DELETE', path, undefined, revision)).rejects.toThrow('HTTP 412');
  expect(await call('GET', versions)).toEqual([]);
  const fresh = await current(call, taskId);
  expect(fresh.content).toEqual(changed);
  await call('DELETE', path, undefined, digest(fresh));
  await expect(call('PUT', path, content, digest(fresh))).rejects.toThrow('HTTP 412');
  await expect(call('GET', path)).rejects.toThrow('HTTP 404');
});

async function oneWinner(first: Promise<unknown>, second: Promise<unknown>) {
  const results = await Promise.allSettled([first, second]);
  expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  const loser = results.find((r) => r.status === 'rejected');
  expect(loser?.reason).toBeInstanceOf(Error);
  expect(String(loser?.reason)).toContain('HTTP 412');
}

test('only one writer can start a draft or replace the same revision', async () => {
  const { taskId, path, versions, revision } = await task('CONCURRENT');
  const { versionId } = z
    .object({ versionId: z.guid() })
    .parse(await call('POST', versions, { note: 'Original', basedOnVersionId: null }, revision));
  const start = () => call('POST', path, { fromVersionId: versionId }, '*');
  await oneWinner(start(), start());
  const copy = await current(call, taskId);
  expect(copy.basedOnVersionId).toBe(versionId);
  const change = (reasoning: string) =>
    call('PUT', path, { ...copy.content, reasoning }, digest(copy));
  await oneWinner(change('First edit'), change('Second edit'));
  const winner = await current(call, taskId);
  expect(['First edit', 'Second edit']).toContain(winner.content.reasoning);
  await expect(start()).rejects.toThrow('HTTP 412');
  expect(await current(call, taskId)).toEqual(winner);
});
