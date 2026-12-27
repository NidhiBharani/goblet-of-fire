import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { z } from 'zod';
import { newPassword, Platform, usePasswordLink, Visitor } from './platform.js';

let platform: Platform;
let app: NestExpressApplication;
let admin: Visitor;

beforeAll(async () => {
  platform = await Platform.start();
  const started = await platform.startApi();
  app = started.app;
  admin = new Visitor(started.origin);
  await usePasswordLink(admin, await platform.setUp(), newPassword());
});

afterAll(async () => {
  await app.close();
  await platform.stop();
});

async function read(path: string) {
  const answer = await admin.call('GET', '/api/' + path);
  expect(answer.status).toBe(200);
  return answer.body;
}

test('setup imports six sourced model families and the installed adapter once', async () => {
  await platform.setUp();
  const settings = z.record(z.string(), z.object({ source: z.url() }));
  const rows = z
    .array(
      z.object({
        kind: z.string(),
        name: z.string(),
        number: z.literal(1),
        entry: z.object({ settings, models: z.array(z.object({ settings })).optional() }),
      }),
    )
    .parse(await read('capability-entries'));
  expect(
    rows
      .filter((row) => row.kind === 'model_family')
      .map((row) => row.name)
      .sort(),
  ).toEqual(['claude', 'deepseek', 'gemini', 'gpt-6', 'mistral', 'qwen']);
  const builds = z.array(z.object({ name: z.string() })).parse(await read('harness-builds'));
  expect(rows.find((row) => row.kind === 'adapter' && row.name === builds[0]?.name)).toBeDefined();
});
