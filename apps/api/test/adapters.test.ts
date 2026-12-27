import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseHarnessManifest } from '@goblet/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { harnessBuildListSchema } from '../src/configs/config.schema.js';
import { harnessesFolder, newPassword, Platform, usePasswordLink, Visitor } from './platform.js';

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

async function choices() {
  const answer = await admin.call('GET', '/api/harness-builds');
  expect(answer.status).toBe(200);
  return harnessBuildListSchema.parse(answer.body);
}

test('setup registers every release once, and all the shipped builds can be chosen', async () => {
  const wanted = globSync('*/manifest.json', { cwd: harnessesFolder }).flatMap((file) => {
    const { name, version, other_versions } = parseHarnessManifest(
      JSON.parse(readFileSync(join(harnessesFolder, file), 'utf8')),
    );
    return [version, ...(other_versions ?? [])].map((release) => `${name} ${release}`);
  });
  const before = await choices();
  expect(before.map(({ name, version }) => `${name} ${version}`).sort()).toEqual(wanted.sort());
  await platform.setUp();
  expect(await choices()).toEqual(before);
});
