import { createHarnessConfig } from '../configs/components.js';
import type { Prisma } from '../generated/prisma/client.js';

const NAME = 'Fewer steps';

/**
 * A second harness config, so that tests can plan a comparison. It differs from the project's first
 * in one thing. Setup calls this only when TEST_TASKS is 1.
 */
export async function prepareTestConfigs(
  database: Prisma.TransactionClient,
  projectId: string,
  adminId: string,
): Promise<void> {
  if (await database.harnessConfig.findFirst({ where: { projectId, name: NAME } })) return;
  const { harnessBuildId } = await houseHarness(database, projectId);
  await createHarnessConfig(database, projectId, adminId, {
    name: NAME,
    harnessBuildId,
    reason: 'Made by setup for tests',
    settings: { memoryMode: 'on', stepBudget: 20 },
  });
}

/** The first version of the harness config that every project is made with. */
export function houseHarness(database: Prisma.TransactionClient, projectId: string) {
  return database.harnessConfigVersion.findFirstOrThrow({
    where: { number: 1, config: { projectId, name: 'House harness' } },
    include: { harnessBuild: true },
  });
}
