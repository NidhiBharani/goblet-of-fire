import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { byCreation, newest } from '../profiles/versions.js';
import type { ConfigSettings } from './config.schema.js';

/** A named version stays as chosen. Each agent's own is resolved afresh at every save. */
export async function lockProfiles(
  database: Prisma.TransactionClient,
  projectId: string,
  profiles: ConfigSettings['profiles'],
): Promise<ConfigSettings['profiles']> {
  if (profiles.mode === 'named') {
    const found = await database.behaviourProfileVersion.findUnique({
      where: { id: profiles.profileVersionId, profile: { projectId } },
      select: { id: true },
    });
    if (!found) throw new BadRequestException('This project has no such profile version.');
    return profiles;
  }
  const agents = await database.agent.findMany({
    where: { projectId },
    orderBy: byCreation,
    select: { id: true, profile: { select: { versions: { ...newest, select: { id: true } } } } },
  });
  const versions = agents.flatMap(
    ({ id: agentId, profile }) =>
      profile?.versions.map(({ id: profileVersionId }) => ({ agentId, profileVersionId })) ?? [],
  );
  return { mode: 'each_agents_own', versions };
}
