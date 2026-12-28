import { existsSync, globSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BadRequestException } from '@nestjs/common';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { visit } from 'jsonc-parser';
import { z } from 'zod';
import { entrySchema } from './capabilities.schema.js';
import { toJson } from '../database/to-json.js';
import { contentHash } from '../content-hash.js';
import type { Prisma } from '../generated/prisma/client.js';

const folder = existsSync('capability-map')
  ? 'capability-map'
  : resolve(import.meta.dirname, '../../../../docs/reference/capability-map');
export function reference(file: string): unknown {
  return JSON.parse(readFileSync(join(folder, file), 'utf8'));
}
const ajv = new Ajv2020({
  strictTypes: false,
  formats: { date: (value: string) => z.iso.date().safeParse(value).success },
});
const validate = ajv.compile(
  z.record(z.string(), z.unknown()).parse(reference('capability.schema.json')),
);

export function checkedEntry(value: unknown) {
  if (typeof value === 'string') {
    const text = value;
    try {
      value = JSON.parse(text);
    } catch {
      let position: number | undefined;
      visit(
        text,
        {
          onError: (_, offset) => {
            position ??= offset;
          },
        },
        { disallowComments: true },
      );
      throw new BadRequestException(
        'Malformed JSON in entry at position ' + String(position ?? text.length),
      );
    }
  }
  if (!validate(value))
    throw new BadRequestException(ajv.errorsText(validate.errors, { dataVar: 'entry' }));
  const parsed = entrySchema.safeParse(value);
  if (!parsed.success) throw new BadRequestException(z.prettifyError(parsed.error));
  return parsed.data;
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
    if (entry.kind === 'pair') throw new Error('Expected a family or an adapter');
    return {
      kind: entry.kind,
      name: entry.name,
      number: 1,
      entry: toJson(entry),
      harnessVersions: entry.kind === 'adapter' ? entry.harness_versions : [],
      note: 'Imported by setup',
      contentHash: contentHash(entry),
    };
  });
  await database.capabilityEntry.createMany({ data, skipDuplicates: true });
  for (const adapter of data.filter((row) => row.kind === 'adapter')) {
    const where = { kind: 'adapter', name: adapter.name } as const;
    const latest = await database.capabilityEntry.findFirst({
      where,
      orderBy: { number: 'desc' },
      select: { id: true, number: true, harnessVersions: true },
    });
    const added: string[] = [];
    for (const version of adapter.harnessVersions) {
      if (latest?.harnessVersions.includes(version)) continue;
      const known = await database.capabilityEntry.findFirst({
        where: { ...where, harnessVersions: { has: version } },
        select: { id: true },
      });
      if (!known) added.push(version);
    }
    if (!added.length || !latest) continue;
    // The shipped map can also list older releases. Keep their saved corrections.
    const entry = checkedEntry({
      ...z.record(z.string(), z.unknown()).parse(adapter.entry),
      harness_versions: added,
    });
    await database.capabilityEntry.create({
      data: {
        ...adapter,
        number: latest.number + 1,
        startedFromId: latest.id,
        entry: toJson(entry),
        harnessVersions: added,
        contentHash: contentHash(entry),
      },
    });
  }
}
