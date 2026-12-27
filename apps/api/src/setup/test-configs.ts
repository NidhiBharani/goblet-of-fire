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
