import { contentHash } from '../content-hash.js';
import type { HarnessBuild, ModelEntry, Prisma } from '../generated/prisma/client.js';
import type { ConfigSettings } from './config.schema.js';

interface NewConfig {
  projectId: string;
  createdById: string;
  name: string;
  /** Why it is made. */
  note: string;
  harnessBuild: HarnessBuild;
  modelEntry: ModelEntry;
  settings: ConfigSettings;
}

/** Makes a config with its first version. */
export async function createConfig(
  database: Prisma.TransactionClient,
  { projectId, createdById, name, note, harnessBuild, modelEntry, settings }: NewConfig,
): Promise<void> {
  const { name: harness, version, image } = harnessBuild;
  await database.config.create({
    data: {
      projectId,
      createdById,
      name,
      versions: {
        create: {
          number: 1,
          note,
          harnessBuildId: harnessBuild.id,
          modelEntryId: modelEntry.id,
          settings,
          contentHash: contentHash({
            harness: { name: harness, version, image },
            model: modelEntry.name,
            settings,
          }),
        },
      },
    },
  });
}
