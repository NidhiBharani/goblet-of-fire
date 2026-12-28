import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';

type Archive = { archivedAt: Date | null; archivedById: string | null };

function byAuthor<T extends { versions: { savedById: string | null }[] }>({
  versions,
  ...item
}: T) {
  const ownerId = versions[0]?.savedById;
  return ownerId ? { ...item, ownerId } : item;
}

/** Keep each library's ownership, archive and project membership queries together. */
export function library(tx: Prisma.TransactionClient, projectId: string, kind: string) {
  const project = { projectId };
  const query = (id?: string) =>
    ({
      where: { projectId, ...(id ? { id } : { archivedAt: { not: null } }) },
      orderBy: { archivedAt: 'desc' },
      select: { projectId: true, id: true, name: true, archivedAt: true },
    }) as const;
  const config = (id?: string) =>
    ({ ...query(id), select: { ...query(id).select, ownerId: true } }) as const;
  // Resources keep the original author's ownership across edits. Only an admin can archive a built-in resource.
  const resource = (id?: string) =>
    ({
      ...query(id),
      select: {
        ...query(id).select,
        versions: { where: { number: 1 }, select: { savedById: true } },
      },
    }) as const;
  const update = (id: string, data: Archive) => ({ where: { projectId, id }, data });
  switch (kind) {
    case 'model-configs':
      return {
        items: (id?: string) => tx.modelConfig.findMany(config(id)),
        archive: (id: string, data: Archive) => tx.modelConfig.update(update(id, data)),
        count: (ids: string[]) =>
          tx.modelConfigVersion.count({ where: { id: { in: ids }, config: project } }),
      };
    case 'harness-configs':
      return {
        items: (id?: string) => tx.harnessConfig.findMany(config(id)),
        archive: (id: string, data: Archive) => tx.harnessConfig.update(update(id, data)),
        count: (ids: string[]) =>
          tx.harnessConfigVersion.count({ where: { id: { in: ids }, config: project } }),
      };
    case 'skills':
      return {
        items: async (id?: string) => (await tx.skill.findMany(resource(id))).map(byAuthor),
        archive: (id: string, data: Archive) => tx.skill.update(update(id, data)),
        count: (ids: string[]) =>
          tx.skillVersion.count({ where: { id: { in: ids }, skill: project } }),
      };
    case 'seed-memories':
      return {
        items: async (id?: string) => (await tx.seedMemory.findMany(resource(id))).map(byAuthor),
        archive: (id: string, data: Archive) => tx.seedMemory.update(update(id, data)),
        count: (ids: string[]) =>
          tx.seedMemoryVersion.count({ where: { id: { in: ids }, seedMemory: project } }),
      };
    default:
      throw new NotFoundException();
  }
}
