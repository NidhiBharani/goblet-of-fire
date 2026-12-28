import { z } from 'zod';
import { sampleProject, scriptHarness } from './platform.js';
import { readFirstHarness } from '../src/setup/harness-folder.js';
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
  const current = readFirstHarness(harnessesFolder).manifest;
  expect(before.filter((b) => b.name === current.name).at(-1)?.version).toBe(current.version);
  expect(before.map(({ name, version }) => `${name} ${version}`).sort()).toEqual(wanted.sort());
  // The oldest release of a harness first, however they were registered.
  expect(before.filter((b) => b.name === current.name).map((b) => b.version)).toEqual([
    '1.1.0',
    '1.1.1',
  ]);
  await platform.setUp();
  expect(await choices()).toEqual(before);
});

test('the adapters section explains failed and missing checks and neither build can be chosen', async () => {
  const project = await sampleProject(admin);
  const root = '/api/projects/' + project;
  const [base] = configVersionListSchema.parse(
    (await admin.call('GET', root + '/config-versions')).body,
  );
  if (!base) throw new Error('Expected a sample version');
  const paired = await makeDraft(admin, project, { main: ['Order total'], compared: [] });
  const { plan: proposed, name: draftName } = await readExperiment(admin, paired);
  const comparison = await admin.call('POST', root + '/configs/' + base.configId + '/versions', {
    configVersionId: base.versionId,
    harnessBuildId: base.harnessBuildId,
    modelEntryId: base.modelEntryId,
    settings: { ...base.settings, stepBudget: 19 },
    reason: 'Check the installed build at start',
  });
  expect(comparison.status).toBe(201);
  const { versionId } = z.object({ versionId: z.guid() }).parse(comparison.body);
  proposed.compared = [{ configVersionId: versionId, label: 'Other step budget' }];
  expect((await admin.call('PUT', paired, { name: draftName, plan: proposed })).status).toBe(200);
  expect((await readExperiment(admin, paired)).review.ready).toBe(true);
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
      const tools = section.settings.settings.tools;
      if (section.name === scriptHarness().manifest.name)
        expect(tools?.reason).toMatch(/web search.*code execution/i);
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
    expect((await readExperiment(admin, paired)).review.ready).toBe(false);
    expect(
      (await readExperiment(admin, paired)).review.readiness.map((c) => c.text).join(),
    ).toContain('unavailable');
    const refused = await admin.call('POST', paired + '/start');
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.body)).toContain('unavailable');
    expect((await readExperiment(admin, paired)).lock).toBeNull();
    for (const release of sections.flatMap(({ builds }) => builds)) {
      const saved = await admin.call('PUT', address, {
        name: 'Try a build',
        plan,
        configChanges: [
          {
            configVersionId: house.versionId,
            modelEntryId: house.modelEntryId,
            settings: { ...house.settings, memoryMode: 'off' },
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
  expect((await admin.call('POST', paired + '/start')).status).toBe(202);
});

async function builds() {
  const answer = await admin.call('GET', '/api/adapters');
  expect(answer.status).toBe(200);
  return adapterListSchema.parse(answer.body).flatMap((section) => section.builds);
}

test('removing a build in use names every saved harness and leaves it installed', async () => {
  const used = (await builds()).find(({ usedBy }) =>
    usedBy.some(({ name }) => name === 'House harness'),
  );
  if (!used) throw new Error('The sample build must name its harness config');
  const answer = await admin.call('POST', `/api/harness-builds/${used.id}/remove`);
  expect(answer).toMatchObject({
    status: 409,
    body: {
      configs: [
        'Coding',
        'File analysis',
        'Focused business',
        'House harness',
        'Mixed use',
        'House config',
      ],
    },
  });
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

test('adding a release imports its map once and keeps earlier releases on their own map', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'added-release-'));
  try {
    const { manifest, capabilities } = readFirstHarness(harnessesFolder);
    const dir = join(folder, manifest.name);
    mkdirSync(dir);
    const version = '9.10.0';
    writeFileSync(
      join(dir, 'manifest.json'),
      JSON.stringify({
        ...manifest,
        version,
        other_versions: [manifest.version, ...(manifest.other_versions ?? [])],
      }),
    );
    writeFileSync(
      join(dir, 'capabilities.json'),
      JSON.stringify({
        ...capabilities,
        label: 'Updated adapter',
        settings: {
          ...capabilities.settings,
          memory_mode: { ...capabilities.settings.memory_mode, max_characters: 5000 },
        },
        harness_versions: [version, ...capabilities.harness_versions],
      }),
    );
    const setup = () => platform.setUp({ env: { HARNESSES_FOLDER: folder } });
    await setup();
    await setup();
    const versions = await admin.call(
      'GET',
      '/api/capability-entries/adapter/' + manifest.name + '/versions',
    );
    expect(versions.body).toMatchObject([
      { number: 2, harnessVersions: [version], entry: { label: 'Updated adapter' } },
      {
        number: 1,
        harnessVersions: capabilities.harness_versions,
        entry: { label: capabilities.label },
      },
    ]);
    const profiles = '/api/projects/' + (await sampleProject(admin)) + '/profiles';
    const [profile] = z
      .array(z.object({ id: z.string() }))
      .parse((await admin.call('GET', profiles)).body);
    if (!profile) throw new Error('Missing sample profile');
    const { harnessSupport } = z
      .object({
        harnessSupport: z.array(
          z.object({ name: z.string(), version: z.string(), maxCharacters: z.number().nullable() }),
        ),
      })
      .parse((await admin.call('GET', profiles + '/' + profile.id)).body);
    const limit = (release: string) =>
      harnessSupport.find((b) => b.name === manifest.name && b.version === release)?.maxCharacters;
    expect(limit(version)).toBe(5000);
    expect(limit(manifest.version)).toBe(2200);
  } finally {
    rmSync(folder, { recursive: true, force: true });
    await platform.setUp();
  }
});
