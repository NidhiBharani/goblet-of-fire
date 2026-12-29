import { BadRequestException, NotFoundException } from '@nestjs/common';
import type {
  Prisma,
  BehaviourProfile,
  BehaviourProfileVersion,
} from '../generated/prisma/client.js';
import { checkResources } from '../configs/component-support.js';
import { describeSkill } from './skills.js';
import { describeSeedMemory } from './seed-memories.js';
import { describe, inProject, newest, versionFields } from './versions.js';
import type { NewProfile, ProfileChange, ProfileAnswer } from './profile.schema.js';

type Database = Prisma.TransactionClient;

/** Look up the exact versions held by the profile, also when a newer one exists. */
export async function profileParts(
  database: Database,
  projectId: string,
  {
    seedMemoryVersionId,
    skillVersionIds,
  }: Pick<ProfileChange, 'skillVersionIds' | 'seedMemoryVersionId'>,
) {
  const memory = seedMemoryVersionId
    ? await database.seedMemoryVersion.findUnique({
        where: { id: seedMemoryVersionId, seedMemory: { projectId } },
        include: { seedMemory: true },
      })
    : null;
  if (seedMemoryVersionId && !memory)
    throw new BadRequestException('This project has no such seed memory version.');
  const versions = await database.skillVersion.findMany({
    where: { id: { in: skillVersionIds }, skill: { projectId } },
    include: { skill: true },
  });
  const byId = new Map(versions.map((version) => [version.id, version]));
  const skills = skillVersionIds.map((id) => {
    const version = byId.get(id);
    if (!version) throw new BadRequestException('This project has no such skill version.');
    return describeSkill(version.skill, version);
  });
  if (new Set(skills.map((skill) => skill.name)).size !== skills.length)
    throw new BadRequestException('Two skills in the profile have the same name.');
  return { skills, seedMemory: memory ? describeSeedMemory(memory.seedMemory, memory) : null };
}

export async function describeProfile(
  database: Database,
  item: BehaviourProfile,
  version: BehaviourProfileVersion,
): Promise<ProfileAnswer> {
  const { instructions, seedMemoryVersionId, skillVersionIds } = version;
  return {
    ...describe(item, version),
    ownerId: item.ownerId,
    harnessName: item.harnessName,
    ...(item.archivedAt ? { archivedAt: item.archivedAt.toISOString() } : {}),
    instructions,
    seedMemoryVersionId,
    skillVersionIds,
    ...(await profileParts(database, item.projectId, version)),
  };
}

export async function saveProfile(
  database: Database,
  projectId: string,
  savedById: string | null,
  input: NewProfile | ProfileChange,
  id?: string,
) {
  if (id) {
    inProject(projectId, id);
    await database.$executeRaw`SELECT 1 FROM "BehaviourProfile" WHERE id=${id}::uuid AND "projectId"=${projectId}::uuid FOR UPDATE`;
  }
  const createdById =
    savedById ??
    (await database.project.findUniqueOrThrow({ where: { id: projectId } })).createdById;
  const item =
    'name' in input
      ? await database.behaviourProfile.create({
          data: {
            projectId,
            harnessName: input.harnessName,
            name: input.name,
            createdById,
            ownerId: createdById,
          },
          include: { versions: newest },
        })
      : await database.behaviourProfile.findUnique({
          where: inProject(projectId, id ?? ''),
          include: { versions: newest },
        });
  if (!item) throw new NotFoundException();
  const { instructions, seedMemoryVersionId, skillVersionIds, reason } = input;
  const content = { instructions, seedMemoryVersionId, skillVersionIds };
  const parts = await profileParts(database, projectId, content);
  await checkResources(database, projectId, content);
  const version = await database.behaviourProfileVersion.create({
    data: {
      profileId: item.id,
      ...content,
      ...versionFields(content, reason, savedById, item.versions[0]),
    },
  });
  return {
    ...describe(item, version),
    ownerId: item.ownerId,
    harnessName: item.harnessName,
    ...(item.archivedAt ? { archivedAt: item.archivedAt.toISOString() } : {}),
    ...content,
    ...parts,
  };
}
