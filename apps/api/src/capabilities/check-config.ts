import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { allowedOptions } from './allowed-options.js';
import { adapterSchema, familySchema, pairSchema } from './capabilities.schema.js';

export interface Selection {
  harnessBuildId: string;
  modelEntryId: string;
}
export async function configOptions(
  database: Prisma.TransactionClient,
  { harnessBuildId, modelEntryId }: Selection,
) {
  const [build, model] = await Promise.all([
    database.harnessBuild.findUnique({ where: { id: harnessBuildId } }),
    database.modelEntry.findUnique({
      where: { id: modelEntryId },
      include: { currentVersion: true },
    }),
  ]);
  if (!build || !model?.currentVersion)
    throw new BadRequestException('Choose an installed build and a registered model.');
  const [adapters, pairs] = await Promise.all([
    database.capabilityEntry.findMany({
      where: { kind: 'adapter', name: build.name },
      orderBy: { number: 'desc' },
    }),
    database.capabilityEntry.findMany({
      where: { kind: 'pair' },
      distinct: ['name'],
      orderBy: [{ createdAt: 'desc' }, { number: 'desc' }],
    }),
  ]);
  const chosen = adapters.find((row) => row.harnessVersions.includes(build.version)) ?? adapters[0];
  if (!chosen)
    throw new BadRequestException('No adapter entry. Choose a harness with a capability entry.');
  const adapter = adapterSchema.parse(chosen.entry);
  const version = model.currentVersion;
  const family = familySchema.parse(version.capabilities);
  const overrides = pairs
    .map((row) => ({ id: row.id, entry: pairSchema.parse(row.entry) }))
    .filter(({ entry }) => entry.adapter === adapter.name);
  const pair =
    overrides.find((p) => p.entry.model === model.name) ??
    overrides.find((p) => p.entry.model === version.family);
  const options = allowedOptions({ adapter, model: family, pair: pair?.entry ?? null });
  for (const [setting, limit] of [
    ['maxOutputTokens', version.maxOutputTokens],
    ['contextWindow', version.contextWindow],
  ] as const) {
    const option = options[setting];
    if (option && limit !== null) option.max = Math.min(option.max ?? limit, limit);
  }
  return {
    options,
    model,
    adapterEntryId: chosen.id,
    modelEntryVersionId: version.id,
    pairEntryId: pair?.id ?? null,
  };
}
