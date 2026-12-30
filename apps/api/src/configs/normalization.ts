import { existsSync, globSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { normalizationSchema } from './config.schema.js';

// Read the adapter's release rules once per process. Previously registered builds
// have immutable database rows and must resolve to the same execution identity.
const root =
  process.env['HARNESSES_FOLDER'] ||
  (existsSync('harnesses')
    ? 'harnesses'
    : resolve(import.meta.dirname, '../../../../python/harnesses'));
const releases = z.record(z.string(), normalizationSchema);
const rules = new Map(
  globSync('*/normalization.json', { cwd: root }).map((path) => {
    const data = releases.parse(JSON.parse(readFileSync(join(root, path), 'utf8')));
    return [basename(dirname(path)), new Map(Object.entries(data))];
  }),
);

export function normalizationFor(name: string, version: string) {
  const adapter = rules.get(name);
  return adapter?.get(version) ?? adapter?.get('*');
}
