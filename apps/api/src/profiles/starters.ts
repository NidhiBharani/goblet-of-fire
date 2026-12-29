import type { Prisma } from '../generated/prisma/client.js';
import { byCreation } from './versions.js';
import { saveSkill } from './skills.js';
import { saveSeedMemory } from './seed-memories.js';
import { createHarnessConfig } from '../configs/components.js';
import { available } from '../adapters/builds.js';
import { fileAnalysis } from './starters/file-analysis.js';
import { coding } from './starters/coding.js';
import { mixedUse } from './starters/mixed-use.js';
import { focusedBusiness } from './starters/focused-business.js';

const starters = [fileAnalysis, focusedBusiness, mixedUse, coding];

export async function addStarters(
  database: Prisma.TransactionClient,
  projectId: string,
  actorId: string,
) {
  // Registration inserts the default harness first, before the sample project exists.
  const builds = await database.harnessBuild.findMany({
    where: { status: { installed: true } },
    orderBy: byCreation,
    include: { status: true },
  });
  const build = builds.find((b) => available(b.status));
  const limits = await database.experimentLimitsVersion.findFirstOrThrow({
    orderBy: { number: 'desc' },
  });
  const tokenBudget = Math.min(limits.tokensPerTrial, 200000);
  const reason = 'Made by setup';
  for (const { name, instructions, memory, skill } of starters) {
    const folder = await saveSkill(database, projectId, null, {
      files: [{ path: 'SKILL.md', content: skill }],
      reason,
    });
    const seed = await saveSeedMemory(database, projectId, null, { name, text: memory, reason });
    if (build) {
      const config = await createHarnessConfig(database, projectId, actorId, {
        name,
        harnessBuildId: build.id,
        reason,
        settings: {
          instructions,
          seedMemoryVersionId: seed.versionId,
          skillVersionIds: [folder.versionId],
          memoryMode: 'on_from_seed',
          tokenBudget,
        },
      });
      await database.harnessConfig.update({
        where: { id: config.configId },
        data: { starter: true },
      });
    }
  }
}
