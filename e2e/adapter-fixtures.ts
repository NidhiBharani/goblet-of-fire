import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { harnessLabel, manifests } from './compose.js';

const folder = resolve(import.meta.dirname, '../python/harnesses');
function textField(data: unknown, key: string): string {
  const found = field(data, key);
  if (typeof found !== 'string') throw new Error('Missing ' + key);
  return found;
}
function field(data: unknown, key: string): unknown {
  if (typeof data !== 'object' || !data) throw new Error('Missing adapter entry.');
  return Object.entries(data).find(([name]) => name === key)?.[1];
}
const adapters = manifests().map((m) => {
  const path = resolve(folder, m.name);
  const entry: unknown = JSON.parse(readFileSync(resolve(path, 'capabilities.json'), 'utf8'));
  const memory = field(field(entry, 'settings'), 'memory_mode');
  return {
    ...m,
    label: textField(entry, 'label').replace(/ Agent$/, ''),
    memory: field(memory, 'support') === 'no' ? textField(memory, 'reason') : '',
    scripts: existsSync(resolve(path, 'test-tasks.json')),
  };
});
function adapter(match: (row: (typeof adapters)[number]) => boolean) {
  const found = adapters.find(match);
  if (!found) throw new Error('Missing adapter for this test');
  return found;
}
const defaultAdapter = adapter((a) => !!a.default);
export const primary = defaultAdapter.label;
export const primaryLabel = harnessLabel(defaultAdapter.name);
export const primaryBuild = primaryLabel + ' ' + defaultAdapter.version;
export const withoutMemory = adapter((a) => !a.scripts && !!a.memory).label;
export const scriptAdapter = adapter((a) => a.scripts);
