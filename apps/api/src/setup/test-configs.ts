import { createHarnessConfig } from '../configs/components.js';
import { harnessSettingsSchema } from '../configs/config.schema.js';
import { saveProfile } from '../profiles/profiles.js';
import { configSettingsSchema } from '../configs/config.schema.js';
import { createConfig } from '../configs/create-config.js';
import type { Prisma } from '../generated/prisma/client.js';

const NAME = 'Fewer steps';

/**
 * A second config, so that tests can plan a comparison. It differs from the project's first in one
 * thing. No route or screen can make one yet. Setup calls this only when TEST_TASKS is 1.
 */
export async function prepareTestConfigs(
  database: Prisma.TransactionClient,
  projectId: string,
  adminId: string,
): Promise<void> {
  if (await database.config.findFirst({ where: { projectId, name: NAME } })) return;
  const { harnessBuild, modelEntry, settings } = await database.configVersion.findFirstOrThrow({
    where: { config: { projectId } },
    include: { harnessBuild: true, modelEntry: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  await createHarnessConfig(database, projectId, adminId, {
    name: NAME,
    harnessBuildId: harnessBuild.id,
    reason: 'Made by setup for tests',
    settings: { memoryMode: 'on', stepBudget: 20 },
  });
  await createConfig(database, {
    projectId,
    createdById: adminId,
    name: NAME,
    note: 'Made by setup for tests',
    harnessBuild,
    modelEntry,
    settings: { ...configSettingsSchema.parse(settings), stepBudget: 20 },
  });
}

/** Isolated compatibility fixtures for old profile tests. Never installed by normal setup. */
export async function prepareTestProfiles(tx: Prisma.TransactionClient, projectId: string) {
  if (await tx.behaviourProfile.findFirst({ where: { projectId } })) return;
  const versions = await tx.harnessConfigVersion.findMany({
    where: { number: 1, config: { projectId } },
    include: { config: true, harnessBuild: true },
  });
  for (const v of versions) {
    const { instructions, skillVersionIds, seedMemoryVersionId } = harnessSettingsSchema.parse(
      v.settings,
    );
    if (!seedMemoryVersionId) continue;
    await saveProfile(tx, projectId, null, {
      name: v.config.name,
      harnessName: v.harnessBuild.name,
      instructions,
      skillVersionIds,
      seedMemoryVersionId,
      reason: 'Made by setup',
    });
  }
}
