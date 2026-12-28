import { checkConfig, refuseInvalid } from '../capabilities/check-config.js';
import type { AdapterSettings } from './adapter-settings.js';
import { contentHash } from '../content-hash.js';
import type { HarnessBuild, ModelEntry, Prisma } from '../generated/prisma/client.js';
import { lockProfiles } from './lock-profiles.js';
import type { z } from 'zod';
import { configSettingsSchema } from './config.schema.js';

interface NewVersion {
  /** Why it is made. */
  note: string;
  harnessBuild: HarnessBuild;
  modelEntry: ModelEntry;
  settings: z.input<typeof configSettingsSchema>;
}

interface NewConfig extends NewVersion {
  projectId: string;
  adapters?: AdapterSettings;
  createdById: string;
  savedById?: string | null;
  name: string;
}

/** Makes a config with its first version. */
export async function createConfig(
  database: Prisma.TransactionClient,
  { projectId, createdById, savedById = null, name, adapters, ...version }: NewConfig,
) {
  const settings = configSettingsSchema.parse(version.settings);
  settings.profiles = await lockProfiles(
    database,
    projectId,
    settings.profiles,
    version.harnessBuild,
  );
  if (adapters && version.settings.memoryMode === undefined)
    settings.memoryMode = await adapters.defaultMemory(
      database,
      version.harnessBuild,
      settings.profiles,
    );
  if (adapters) {
    refuseInvalid(
      await checkConfig(database, {
        harnessBuildId: version.harnessBuild.id,
        modelEntryId: version.modelEntry.id,
        settings,
      }),
    );
  }
  return storeLockedConfig(database, {
    projectId,
    createdById,
    savedById,
    name,
    ...version,
    settings,
  });
}

/** A copy already has its own agent ids and exact profile versions in the destination. */
export function storeLockedConfig(
  database: Prisma.TransactionClient,
  { projectId, createdById, savedById = null, name, ...version }: NewConfig,
) {
  return database.config.create({
    data: {
      projectId,
      createdById,
      ownerId: createdById,
      name,
      versions: { create: { number: 1, savedById, ...versionContent(version) } },
    },
    select: { id: true },
  });
}

/** What a row of a version holds, besides whose it is and its number. */
export function versionContent({ note, harnessBuild, modelEntry, settings }: NewVersion) {
  const { name, version, image } = harnessBuild;
  return {
    note,
    harnessBuildId: harnessBuild.id,
    modelEntryId: modelEntry.id,
    settings: configSettingsSchema.parse(settings),
    contentHash: contentHash({
      harness: { name, version, image },
      model: modelEntry.name,
      settings,
    }),
  };
}
