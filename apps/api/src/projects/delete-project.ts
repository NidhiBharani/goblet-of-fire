import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { Database } from '../database/database.js';
import { recordActivity } from '../platform/activity.js';
import { isId } from '../is-id.js';

/** Only the initial set and setup-generated library can be removed with a project.
 * PostgreSQL also refuses any remaining references, including retained spend. */
export async function deleteEmptyProject(db: Database, projectId: string, accountId: string) {
  if (!isId(projectId)) throw new NotFoundException();
  try {
    await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "Project" WHERE id=${projectId}::uuid FOR UPDATE`;
        const project = await tx.project.findUnique({ where: { id: projectId, demo: false } });
        if (!project) throw new NotFoundException();
        const [dependency] = await tx.$queryRaw<{ name: string }[]>`
        SELECT i.name FROM managed_item i
        WHERE i."projectId"=${projectId}::uuid AND NOT (
          (i.kind='harness_config' AND EXISTS(
            SELECT FROM "HarnessConfig" h JOIN "HarnessConfigVersion" v ON v."configId"=h.id
            WHERE h.id=i.id AND h.starter AND v.number=1
              AND NOT EXISTS(SELECT FROM "HarnessConfigVersion" WHERE "configId"=h.id AND number>1)))
          OR (i.kind='skill' AND NOT EXISTS(SELECT FROM "SkillVersion" WHERE "skillId"=i.id AND ("savedById" IS NOT NULL OR number>1)))
          OR (i.kind='seed_memory' AND NOT EXISTS(SELECT FROM "SeedMemoryVersion" WHERE "seedMemoryId"=i.id AND ("savedById" IS NOT NULL OR number>1)))
        ) ORDER BY i.kind,i.name LIMIT 1`;
        if (dependency)
          throw new ConflictException(
            'This project still contains ' +
              dependency.name +
              '. Remove its items or archive the project.',
          );
        if (
          (await tx.versionDraft.count({ where: { projectId } })) ||
          (await tx.invitation.count({ where: { projectId } })) ||
          (await tx.chat.count({ where: { projectId } }))
        )
          throw new ConflictException(
            'This project still has drafts, invitations or chats. Archive it instead.',
          );
        await tx.$executeRaw`SET LOCAL goblet.delete_item = 'on'`;
        await tx.harnessConfigVersion.deleteMany({
          where: { config: { projectId, starter: true } },
        });
        await tx.harnessConfig.deleteMany({ where: { projectId, starter: true } });
        await tx.skillVersion.deleteMany({ where: { skill: { projectId }, savedById: null } });
        await tx.skill.deleteMany({ where: { projectId } });
        await tx.seedMemoryVersion.deleteMany({
          where: { seedMemory: { projectId }, savedById: null },
        });
        await tx.seedMemory.deleteMany({ where: { projectId } });
        await tx.taskSet.deleteMany({ where: { projectId, id: projectId } });
        await tx.project.delete({ where: { id: projectId } });
        await recordActivity(tx, {
          accountId,
          projectId,
          action: 'item_deleted',
          targetKind: 'project',
          targetId: projectId,
          targetName: project.name,
        });
      },
      { isolationLevel: 'Serializable' },
    );
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      ['P2003', 'P2034'].includes(error.code)
    )
      throw new ConflictException(
        'This project still has members, history or other dependencies. Archive it instead.',
      );
    throw error;
  }
}
