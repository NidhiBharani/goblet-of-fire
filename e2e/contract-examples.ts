import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

const content = z.object({ valid: z.record(z.string(), z.unknown()) });

/** The valid examples in a file of the contracts, by name. */
export function validExamples(file: string): Record<string, unknown> {
  const path = resolve(import.meta.dirname, '../packages/contracts/examples', file);
  return content.parse(JSON.parse(readFileSync(path, 'utf8'))).valid;
}
