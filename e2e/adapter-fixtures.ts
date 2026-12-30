import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { capabilities, harnessFolder, manifests } from './compose.js';

const [primary] = manifests();
export const primaryLabel = capabilities(primary.name).label;
export const primaryBuild = primaryLabel + ' ' + primary.version;

function findScriptAdapter() {
  const manifest = manifests().find(({ name }) =>
    existsSync(resolve(harnessFolder(name), 'test-tasks.json')),
  );
  if (!manifest) throw new Error('Missing adapter with test scripts');
  const { label, settings } = capabilities(manifest.name);
  return { ...manifest, label, memory: settings.memory_mode.reason ?? '' };
}
/** The harness that runs the scripted test tasks. */
export const scriptAdapter = findScriptAdapter();
