import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseHarnessManifest, type HarnessManifest } from '@goblet/contracts';

/** What setup reads of a harness's own folder. */
export interface HarnessFolder {
  manifest: HarnessManifest;
  /** The tasks that drive this harness through its own tools, for tests. Not checked yet. */
  testTasks: unknown;
}

/** Reads the harness chosen for the sample config. A lone older manifest still works. */
export function readFirstHarness(harnessesFolder: string): HarnessFolder {
  const folders = readdirSync(harnessesFolder)
    .filter((name) => existsSync(join(harnessesFolder, name, 'manifest.json')))
    .map((name) => join(harnessesFolder, name))
    .map((folder) => ({
      folder,
      manifest: parseHarnessManifest(readJson(join(folder, 'manifest.json'))),
    }));
  const defaults = folders.filter(({ manifest }) => manifest.default);
  const [chosen, another] = defaults.length ? defaults : folders;
  if (!chosen || another) throw new Error(`${harnessesFolder} must have one default harness`);
  const { folder, manifest } = chosen;
  const testTasks = join(folder, 'test-tasks.json');
  return {
    manifest,
    testTasks: existsSync(testTasks) ? readJson(testTasks) : [],
  };
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}
