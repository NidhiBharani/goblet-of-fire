import type { Prisma } from '../generated/prisma/client.js';
import {
  configSettingsSchema,
  harnessSettingsSchema,
  type ConfigSummary,
  type ConfigVersionAnswer,
} from './config.schema.js';

export const versionParts = { config: true, harnessBuild: true, modelEntry: true } as const;
type Version = Prisma.ConfigVersionGetPayload<{ include: typeof versionParts }>;

/** Whole config versions, each config's together and its newest first. */
export async function readConfigVersions(
  database: Prisma.TransactionClient,
  where: Prisma.ConfigVersionWhereInput,
): Promise<ConfigVersionAnswer[]> {
  const versions = await database.configVersion.findMany({
    where,
    include: { ...versionParts, modelEntryVersion: { select: { number: true } } },
    orderBy: [{ config: { createdAt: 'asc' } }, { configId: 'asc' }, { number: 'desc' }],
  });
  return versions.map((version) => {
    const settings = configSettingsSchema.parse(version.settings);
    return {
      warning:
        settings.memoryMode === 'shared'
          ? 'Shared memory carries over between trials. There will be no verdict.'
          : null,
      ...describeVersion(version),
      ...(version.modelConfigVersionId
        ? {
            modelConfigVersionId: version.modelConfigVersionId,
            harnessConfigVersionId: version.harnessConfigVersionId,
            modelEntryVersionId: version.modelEntryVersionId,
            modelEntryNumber: version.modelEntryVersion?.number,
            harnessSettings: harnessSettingsSchema.parse(version.harnessSettings),
          }
        : {}),
      note: version.note,
      startedFromId: version.startedFromId,
      savedById: version.savedById,
      createdAt: version.createdAt.toISOString(),
      contentHash: version.contentHash,
      harnessBuildId: version.harnessBuildId,
      modelEntryId: version.modelEntryId,
      settings,
    };
  });
}

export function describeVersion(version: Version): ConfigSummary {
  const { id, number, config, harnessBuild, modelEntry } = version;
  return {
    versionId: id,
    configId: config.id,
    ownerId: config.ownerId,
    ...(config.archivedAt ? { archivedAt: config.archivedAt.toISOString() } : {}),
    name: config.name,
    number,
    harness: { name: harnessBuild.name, version: harnessBuild.version },
    model: modelEntry.name,
  };
}
