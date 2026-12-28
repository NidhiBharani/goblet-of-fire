import { NotFoundException } from '@nestjs/common';
import type { Prisma, SeedMemory, SeedMemoryVersion } from '../generated/prisma/client.js';
import type { NewSeedMemory, SeedMemoryAnswer, SeedMemoryChange } from './profile.schema.js';
import { describe, inProject, newest, versionFields } from './versions.js';

export function describeSeedMemory(item: SeedMemory, version: SeedMemoryVersion): SeedMemoryAnswer {
  return { ...describe(item, version), text: version.text };
}

export async function saveSeedMemory(
  database: Prisma.TransactionClient,
  projectId: string,
  savedById: string | null,
  input: NewSeedMemory | SeedMemoryChange,
  id?: string,
  origin?: import('./versions.js').DraftOrigin,
) {
  if (id) {
    inProject(projectId, id);
    await database.$executeRaw`SELECT 1 FROM "SeedMemory" WHERE id=${id}::uuid AND "projectId"=${projectId}::uuid FOR UPDATE`;
  }
  const item =
    'name' in input
      ? await database.seedMemory.create({
          data: { projectId, name: input.name },
          include: { versions: newest },
        })
      : await database.seedMemory.findUnique({
          where: { ...inProject(projectId, id ?? ''), archivedAt: null },
          include: { versions: newest },
        });
  if (!item) throw new NotFoundException();
  const { text, reason } = input;
  const version = await database.seedMemoryVersion.create({
    data: {
      seedMemoryId: item.id,
      text,
      ...versionFields({ text }, reason, savedById, item.versions[0], origin),
    },
  });
  return describeSeedMemory(item, version);
}
