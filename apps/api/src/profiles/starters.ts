import type { Prisma } from '../generated/prisma/client.js';
import { byCreation } from './versions.js';
import { saveSkill } from './skills.js';
import { saveSeedMemory } from './seed-memories.js';
import { saveProfile } from './profiles.js';
import { fileAnalysis } from './starters/file-analysis.js';
import { coding } from './starters/coding.js';
import { mixedUse } from './starters/mixed-use.js';
import { focusedBusiness } from './starters/focused-business.js';

const starters = [fileAnalysis, focusedBusiness, mixedUse, coding];

/** Also on upgrade, when a task already belongs to one of these agents. */
export async function addStarters(
  database: Prisma.TransactionClient,
  projectId: string,
  createdById: string,
) {
  // Registration inserts the default harness first, before the sample project exists.
  const { name: harnessName } = await database.harnessBuild.findFirstOrThrow({
    where: { status: { installed: true } },
    orderBy: byCreation,
  });
  const reason = 'Made by setup';
  for (const { name, agent, instructions, memory, skill } of starters) {
    const folder = await saveSkill(database, projectId, null, {
      files: [{ path: 'SKILL.md', content: skill }],
      reason,
    });
    const seed = await saveSeedMemory(database, projectId, null, { name, text: memory, reason });
    const profile = await saveProfile(database, projectId, null, {
      name,
      harnessName,
      instructions,
      seedMemoryVersionId: seed.versionId,
      skillVersionIds: [folder.versionId],
      reason,
    });
    await database.agent.upsert({
      where: { projectId_name: { projectId, name: agent } },
      create: { projectId, name: agent, createdById, ownerId: createdById, profileId: profile.id },
      update: { profileId: profile.id },
    });
  }
}
