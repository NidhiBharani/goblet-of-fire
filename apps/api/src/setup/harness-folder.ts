import { toJson } from '../database/to-json.js';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { parseHarnessManifest, type HarnessManifest } from '@goblet/contracts';
import {
  adapterEntrySchema,
  kitSchema,
  type AdapterEntry,
  type Kit,
} from '../adapters/adapter.schema.js';
import { Prisma } from '../generated/prisma/client.js';

/** What setup reads of a harness's own folder. */
export interface HarnessFolder {
  manifest: HarnessManifest;
  capabilities: AdapterEntry;
  results: Record<string, Kit>;
  /** The tasks that drive this harness through its own tools, for tests. */
  testTasks: unknown;
}

export function readHarnesses(root: string): HarnessFolder[] {
  const folders = readdirSync(root)
    .map((name) => join(root, name))
    .filter((folder) => existsSync(join(folder, 'manifest.json')))
    .sort()
    .map((folder) => ({
      manifest: parseHarnessManifest(readJson(join(folder, 'manifest.json'))),
      capabilities: adapterEntrySchema.parse(readJson(join(folder, 'capabilities.json'))),
      results: z
        .record(z.string(), kitSchema)
        .parse(optionalJson(join(folder, 'kit-results.json')) ?? {}),
      testTasks: optionalJson(join(folder, 'test-tasks.json')) ?? [],
    }));
  const marked = folders.filter(({ manifest }) => manifest.default);
  if (!folders.length || marked.length > 1)
    throw new Error(`Expected one default harness in ${root}`);
  // Old installations have no marker and used the first folder by name.
  return folders.sort(
    (a, b) => Number(b.manifest.default ?? false) - Number(a.manifest.default ?? false),
  );
}

export function readFirstHarness(root: string): HarnessFolder {
  const [first] = readHarnesses(root);
  if (!first) throw new Error(`${root} holds no harness`);
  return first;
}

function optionalJson(path: string): unknown {
  return existsSync(path) ? readJson(path) : null;
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** Every release has its own image. Keep an older row that uses the original image alias. */
export async function registerBuilds(database: Prisma.TransactionClient, root: string) {
  const registered: string[] = [];
  for (const { manifest, results, capabilities } of readHarnesses(root)) {
    const { name } = manifest;
    for (const version of [manifest.version, ...(manifest.other_versions ?? [])]) {
      const image = `${manifest.image}-${version.replaceAll(/[^a-z0-9.]/g, '-')}`;
      const previous = await database.harnessBuild.findFirst({
        where: { name },
        orderBy: [
          { number: { sort: 'desc', nulls: 'last' } },
          { createdAt: 'desc' },
          { id: 'desc' },
        ],
        select: { id: true, number: true },
      });
      const { id } = await database.harnessBuild.upsert({
        where: { name_version: { name, version } },
        create: {
          name,
          version,
          image,
          number:
            (previous?.number ??
              (previous ? await database.harnessBuild.count({ where: { name } }) : 0)) + 1,
          startedFromId: previous?.id ?? null,
          note: 'Registered by setup',
          settings: toJson(capabilities),
        },
        update: {},
      });
      registered.push(id);
      const kit = results[version] ?? Prisma.DbNull;
      await database.harnessBuildStatus.upsert({
        where: { harnessBuildId: id },
        create: { harnessBuildId: id, kit },
        update: { kit },
      });
    }
  }
  await database.harnessBuildStatus.updateMany({
    where: { harnessBuildId: { notIn: registered } },
    data: { installed: false, kit: Prisma.DbNull },
  });
}
