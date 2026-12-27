import { requireBuild } from '../adapters/builds.js';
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
): Promise<Map<string, string>> {
  const madeFrom = new Map<string, string>();
  if (changes.length === 0) return madeFrom;
  const ids = changes.map(({ configVersionId }) => configVersionId);
  // In one order, so that two saves of the same configs never wait for each other.
  await database.$executeRaw`
    SELECT 1 FROM "Config"
    WHERE "id" IN (SELECT "configId" FROM "ConfigVersion" WHERE "id" = ANY(${ids}::uuid[]))
    ORDER BY "id" FOR UPDATE`;

  for (const { configVersionId, harnessBuildId, modelEntryId, settings, reason } of changes) {
    const from = await database.configVersion.findUniqueOrThrow({
      where: { id: configVersionId },
      include: versionParts,
    });
    const harnessBuild = await requireBuild(database, harnessBuildId);
    const modelEntry = await database.modelEntry.findUniqueOrThrow({ where: { id: modelEntryId } });
    const differences = differencesBetween(
      {
        harness: from.harnessBuild,
        model: from.modelEntry.name,
        settings: configSettingsSchema.parse(from.settings),
      },
      { harness: harnessBuild, model: modelEntry.name, settings },
    );
    if (differences.length === 0) continue;

    const { _max: last } = await database.configVersion.aggregate({
      where: { configId: from.configId },
      _max: { number: true },
    });
    const made = await database.configVersion.create({
      data: {
        configId: from.configId,
        number: (last.number ?? 0) + 1,
        ...versionContent({ note: reason, harnessBuild, modelEntry, settings }),
      },
    });
    madeFrom.set(configVersionId, made.id);
  }
  return madeFrom;
}
