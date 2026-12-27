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

test('capability edits keep the author, time and reason, reject invalid JSON and survive setup', async () => {
  const path = 'capability-entries/model_family/deepseek/versions';
  const first = z
    .array(z.object({ id: z.string(), entry: z.record(z.string(), z.json()) }))
    .parse(await read(path))[0];
  const edit = (entry: unknown) =>
    admin.call('POST', '/api/' + path, { entry, baseNumber: 1, reason: 'Correct the label' });
  const broken = await edit('{"kind":,}');
  expect(broken.status).toBe(400);
  expect(JSON.stringify(broken.body)).toMatch(/position|column/i);
  const invalid = await edit({ ...first?.entry, label: 0 });
  expect(invalid.status).toBe(400);
  expect(JSON.stringify(invalid.body)).toContain('label');
  const entry = { ...first?.entry, label: 'DeepSeek family' };
  expect((await edit(entry)).status).toBe(201);
  expect((await edit(entry)).status).toBe(409);
  await platform.setUp();
  expect(await read(path)).toMatchObject([
    {
      number: 2,
      entry,
      note: 'Correct the label',
      savedById: expect.any(String),
      createdAt: expect.any(String),
      startedFromId: first?.id,
    },
    { number: 1, savedById: null },
  ]);
});
