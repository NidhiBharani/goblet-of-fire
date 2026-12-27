import { existsSync, globSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BadRequestException } from '@nestjs/common';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { z } from 'zod';
import { contentHash } from '../content-hash.js';
import type { Prisma } from '../generated/prisma/client.js';

const folder = existsSync('capability-map')
  ? 'capability-map'
  : resolve(import.meta.dirname, '../../../../docs/reference/capability-map');
function reference(file: string): unknown {
  return JSON.parse(readFileSync(join(folder, file), 'utf8'));
}
const ajv = new Ajv2020({
  strictTypes: false,
  formats: { date: (value: string) => z.iso.date().safeParse(value).success },
});
const validate = ajv.compile(
  z.record(z.string(), z.unknown()).parse(reference('capability.schema.json')),
);

const entrySchema = z
  .object({
    kind: z.enum(['adapter', 'model_family']),
    name: z.string(),
    harness_versions: z.array(z.string()).optional(),
  })
  .catchall(z.json());

export function checkedEntry(value: unknown) {
  if (!validate(value))
    throw new BadRequestException(ajv.errorsText(validate.errors, { dataVar: 'entry' }));
  return entrySchema.parse(value);
}

export async function importCapabilities(
  database: Prisma.TransactionClient,
  harnessesFolder: string,
) {
  const families = z.array(z.json()).parse(reference('model-families.json'));
  const adapters = globSync('*/capabilities.json', { cwd: harnessesFolder }).map((file) =>
    z.json().parse(JSON.parse(readFileSync(join(harnessesFolder, file), 'utf8'))),
  );
  const data = [...families, ...adapters].map((value) => {
    const entry = checkedEntry(value);
    return {
      kind: entry.kind,
      name: entry.name,
      number: 1,
      entry,
      harnessVersions: entry.harness_versions ?? [],
      note: 'Imported by setup',
      contentHash: contentHash(entry),
    };
  });
  await database.capabilityEntry.createMany({ data, skipDuplicates: true });
}
