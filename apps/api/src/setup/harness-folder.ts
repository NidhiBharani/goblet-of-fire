import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseHarnessManifest, type HarnessManifest } from '@goblet/contracts';

/** What setup reads of a harness's own folder. */
export interface HarnessFolder {
  manifest: HarnessManifest;
  /** The tasks that drive this harness through its own tools, for tests. Not checked yet. */
  testTasks: unknown;
}

/** Reads the first harness by name, the one setup makes its config on. */
export function readFirstHarness(harnessesFolder: string): HarnessFolder {
  const [folder] = readdirSync(harnessesFolder)
    .filter((name) => existsSync(join(harnessesFolder, name, 'manifest.json')))
    .map((name) => join(harnessesFolder, name))
    .sort();
  if (folder === undefined) throw new Error(`${harnessesFolder} holds no harness`);
  const testTasks = join(folder, 'test-tasks.json');
  return {
    manifest: parseHarnessManifest(readJson(join(folder, 'manifest.json'))),
    testTasks: existsSync(testTasks) ? readJson(testTasks) : [],
  };
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}
