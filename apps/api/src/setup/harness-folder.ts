import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseHarnessManifest, type HarnessManifest } from '@goblet/contracts';

/** What setup reads of a harness's own folder. */
export interface HarnessFolder {
  manifest: HarnessManifest;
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
