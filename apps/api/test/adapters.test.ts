import {
  copyFileSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { adapterListSchema } from '../src/adapters/adapter.schema.js';
import { join } from 'node:path';
import { parseHarnessManifest } from '@goblet/contracts';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { makeDraft, readExperiment } from './experiment-drafts.js';
import { configVersionListSchema, harnessBuildListSchema } from '../src/configs/config.schema.js';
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
  // The oldest release of a harness first, however they were registered.
  expect(before.filter((b) => b.name === 'hermes').map((b) => b.version)).toEqual([
    '1.1.0',
    '1.1.1',
  ]);
  await platform.setUp();
  expect(await choices()).toEqual(before);
});

test('the adapters section explains failed and missing checks and neither build can be chosen', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'build-kit-'));
  try {
    for (const file of globSync('*/manifest.json', { cwd: harnessesFolder })) {
      const { name, version, other_versions } = parseHarnessManifest(
        JSON.parse(readFileSync(join(harnessesFolder, file), 'utf8')),
      );
      mkdirSync(join(folder, name));
      for (const part of ['manifest.json', 'capabilities.json']) {
        copyFileSync(join(harnessesFolder, name, part), join(folder, name, part));
      }
      if (other_versions?.length) {
        writeFileSync(
          join(folder, name, 'kit-results.json'),
          JSON.stringify({
            [version]: { passed: 12, total: 13, failures: ['stops when told'] },
          }),
        );
      }
    }
    await platform.setUp({ env: { HARNESSES_FOLDER: folder } });
    const answer = await admin.call('GET', '/api/adapters');
    expect(answer.status).toBe(200);
    const sections = adapterListSchema.parse(answer.body);
    for (const section of sections) {
      expect(section.settings.name).toBe(section.name);
      expect(section.settings.label).toBe(section.label);
    }
    const builds = sections
      .find((section) => section.builds.length > 1)
      ?.builds.map(({ installed, kit }) => ({ installed, kit }));
    expect(builds).toContainEqual({
      installed: true,
      kit: { passed: 12, total: 13, failures: ['stops when told'] },
    });
    expect(builds).toContainEqual({
      installed: true,
      kit: { passed: 0, total: 0, failures: ['No test kit result.'] },
    });
    expect(await choices()).toEqual([]);
    const usage = sections.flatMap(({ builds }) => builds.flatMap(({ usedBy }) => usedBy))[0];
    if (!usage) throw new Error('Expected a sample config');
    const { projectId } = usage;
    const address = await makeDraft(admin, projectId, { main: ['Order total'], compared: [] });
    const { plan } = await readExperiment(admin, address);
    const [house] = configVersionListSchema.parse(
      (await admin.call('GET', `/api/projects/${projectId}/config-versions`)).body,
    );
    if (!house) throw new Error('Expected a sample version');
    for (const release of sections.flatMap(({ builds }) => builds)) {
      const saved = await admin.call('PUT', address, {
        name: 'Try a build',
        plan,
        configChanges: [
          {
            configVersionId: house.versionId,
            modelEntryId: house.modelEntryId,
            settings: house.settings,
            harnessBuildId: release.id,
            reason: 'Check the build',
          },
        ],
      });
      expect(saved.status).toBe(400);
      expect(JSON.stringify(saved.body)).toContain(release.kit.failures[0]);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
    await platform.setUp();
  }
});

async function builds() {
  const answer = await admin.call('GET', '/api/adapters');
  expect(answer.status).toBe(200);
  return adapterListSchema.parse(answer.body).flatMap((section) => section.builds);
}

test('removing a build in use names the config and leaves it installed', async () => {
  const used = (await builds()).find(({ usedBy }) =>
    usedBy.some(({ name }) => name === 'House config'),
  );
  if (!used) throw new Error('The sample build must name its config');
  const answer = await admin.call('POST', `/api/harness-builds/${used.id}/remove`);
  expect(answer).toMatchObject({ status: 409, body: { configs: ['House config'] } });
  expect((await builds()).find(({ id }) => id === used.id)?.installed).toBe(true);
});

test('an unused release stays removed after setup and can be installed again', async () => {
  const build = (await builds()).find(({ usedBy }) => usedBy.length === 0);
  if (!build) throw new Error('Expected another shipped release');
  const address = `/api/harness-builds/${build.id}`;
  expect(await admin.call('POST', `${address}/remove`)).toEqual({
    status: 200,
    body: { installed: false },
  });
  await platform.setUp();
  expect((await builds()).find(({ id }) => id === build.id)?.installed).toBe(false);
  expect((await choices()).map(({ id }) => id)).not.toContain(build.id);
  expect(await admin.call('POST', `${address}/install`)).toEqual({
    status: 200,
    body: { installed: true },
  });
  expect((await builds()).find(({ id }) => id === build.id)).toEqual(build);
});
