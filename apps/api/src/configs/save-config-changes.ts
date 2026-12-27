import { requireBuild } from '../adapters/builds.js';
import { ConflictException, BadRequestException } from '@nestjs/common';
import { lockProfiles } from './lock-profiles.js';
import type { Prisma } from '../generated/prisma/client.js';
import { differencesBetween } from './config-difference.js';
import { versionParts } from './config-versions.js';
import { configSettingsSchema, type ConfigChange } from './config.schema.js';
import { versionContent } from './create-config.js';

/**
 * Saves each change as the next version of its config, and returns the new version of each version
 * a change started from. A change to what the version holds already makes none. Everything a change
 * names must exist. The database must be in a transaction, as two saves take turns until it ends.
 */
export async function saveConfigChanges(
  database: Prisma.TransactionClient,
  changes: ConfigChange[],
  savedById: string,
  seenVersionId?: string,
): Promise<Map<string, string>> {
  const madeFrom = new Map<string, string>();
  if (changes.length === 0) return madeFrom;
  const ids = changes.map(({ configVersionId }) => configVersionId);
  // In one order, so that two saves of the same configs never wait for each other.
  await database.$executeRaw`
    SELECT 1 FROM "Config"
    WHERE "id" IN (SELECT "configId" FROM "ConfigVersion" WHERE "id" = ANY(${ids}::uuid[]))
    ORDER BY "id" FOR UPDATE`;

  for (const {
    configVersionId,
    harnessBuildId,
    modelEntryId,
    settings: requested,
    reason,
  } of changes) {
    const from = await database.configVersion.findUniqueOrThrow({
      where: { id: configVersionId },
      include: versionParts,
    });
    const known = await database.harnessBuild.findUnique({ where: { id: harnessBuildId } });
    const modelEntry = await database.modelEntry.findUnique({ where: { id: modelEntryId } });
    if (!known || !modelEntry)
      throw new BadRequestException(
        'Choose an installed harness build and an existing model entry.',
      );
    const harnessBuild = await requireBuild(database, harnessBuildId);
    const original = configSettingsSchema.parse(from.settings);
    const restore =
      seenVersionId &&
      harnessBuildId === from.harnessBuildId &&
      modelEntryId === from.modelEntryId &&
      differencesBetween(
        { harness: harnessBuild, model: modelEntry.name, settings: original },
        { harness: harnessBuild, model: modelEntry.name, settings: requested },
      ).length === 0;
    const profiles = restore
      ? original.profiles
      : await lockProfiles(database, from.config.projectId, requested.profiles);
    const settings = { ...requested, profiles };
    const differences = differencesBetween(
      {
        harness: from.harnessBuild,
        model: from.modelEntry.name,
        settings: configSettingsSchema.parse(from.settings),
      },
      { harness: harnessBuild, model: modelEntry.name, settings },
    );
    if (seenVersionId) {
      const newest = await database.configVersion.findFirst({
        where: { configId: from.configId },
        orderBy: { number: 'desc' },
      });
      if (newest?.id !== seenVersionId) throw new ConflictException('A newer version was saved.');
    } else if (differences.length === 0) continue;

    const { _max: last } = await database.configVersion.aggregate({
      where: { configId: from.configId },
      _max: { number: true },
    });
    const made = await database.configVersion.create({
      data: {
        configId: from.configId,
        startedFromId: from.id,
        savedById,
        number: (last.number ?? 0) + 1,
        ...versionContent({ note: reason, harnessBuild, modelEntry, settings }),
      },
    });
    madeFrom.set(configVersionId, made.id);
  }
  return madeFrom;
}
