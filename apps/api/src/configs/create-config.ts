import { contentHash } from '../content-hash.js';
import type { HarnessBuild, ModelEntry, Prisma } from '../generated/prisma/client.js';
import type { ConfigSettings } from './config.schema.js';

interface NewVersion {
  /** Why it is made. */
  note: string;
  harnessBuild: HarnessBuild;
  modelEntry: ModelEntry;
  settings: ConfigSettings;
}

interface NewConfig extends NewVersion {
  projectId: string;
  createdById: string;
  name: string;
}

/** Makes a config with its first version. */
export async function createConfig(
  database: Prisma.TransactionClient,
  { projectId, createdById, name, ...version }: NewConfig,
): Promise<void> {
  await database.config.create({
    data: {
      projectId,
      createdById,
      ownerId: createdById,
      name,
      versions: { create: { number: 1, ...versionContent(version) } },
    },
  });
}

/** What a row of a version holds, besides whose it is and its number. */
export function versionContent({ note, harnessBuild, modelEntry, settings }: NewVersion) {
  const { name, version, image } = harnessBuild;
  return {
    note,
    harnessBuildId: harnessBuild.id,
    modelEntryId: modelEntry.id,
    settings,
    contentHash: contentHash({
      harness: { name, version, image },
      model: modelEntry.name,
      settings,
    }),
  };
}
