import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { byCreation, newest } from '../profiles/versions.js';
import { configSettingsSchema, type ConfigSettings } from './config.schema.js';

/** A named version stays as chosen. Each agent's own is resolved afresh at every save. */
export async function lockProfiles(
  database: Prisma.TransactionClient,
  projectId: string,
  profiles: ConfigSettings['profiles'],
): Promise<ConfigSettings['profiles']> {
  if (profiles.mode === 'named') {
    const found = await database.behaviourProfileVersion.findUnique({
      where: { id: profiles.profileVersionId, profile: { projectId, archivedAt: null } },
      select: { id: true },
    });
    if (!found) throw new BadRequestException('This project has no such profile version.');
    return profiles;
  }
  const agents = await database.agent.findMany({
    where: { projectId, archivedAt: null },
    orderBy: byCreation,
    select: { id: true, profile: { select: { versions: { ...newest, select: { id: true } } } } },
  });
  const versions = agents.flatMap(
    ({ id: agentId, profile }) =>
      profile?.versions.map(({ id: profileVersionId }) => ({ agentId, profileVersionId })) ?? [],
  );
  return { mode: 'each_agents_own', versions };
}

/** Resolve once at the start, so every repetition and retry uses the same profile. */
export async function trialProfiles(
  database: Prisma.TransactionClient,
  projectId: string,
  configVersionIds: string[],
  taskVersionIds: string[],
) {
  const configs = await database.configVersion.findMany({
    where: { id: { in: configVersionIds }, config: { projectId, archivedAt: null } },
    select: { id: true, settings: true },
  });
  const tasks = await database.taskVersion.findMany({
    where: {
      id: { in: taskVersionIds },
      task: { projectId, archivedAt: null, agent: { archivedAt: null } },
    },
    select: { id: true, task: { select: { agentId: true } } },
  });
  const current = await lockProfiles(database, projectId, {
    mode: 'each_agents_own',
    versions: [],
  });
  const latest = new Map(
    current.mode === 'each_agents_own'
      ? current.versions.map((v) => [v.agentId, v.profileVersionId])
      : [],
  );
  const agents = new Map(tasks.map(({ id, task }) => [id, task.agentId]));
  const versions = new Map(
    configs.map(({ id, settings }) => {
      const { profiles } = configSettingsSchema.parse(settings);
      return [
        id,
        profiles.mode === 'named'
          ? profiles.profileVersionId
          : new Map(profiles.versions.map((v) => [v.agentId, v.profileVersionId])),
      ];
    }),
  );
  const archived = await database.behaviourProfileVersion.findMany({
    where: { profile: { projectId, archivedAt: { not: null } } },
    select: { id: true },
  });
  const hidden = new Set(archived.map((v) => v.id));
  return (configVersionId: string, taskVersionId: string) => {
    const selected = versions.get(configVersionId);
    const agent = agents.get(taskVersionId);
    if (!selected || !agent)
      throw new BadRequestException('This project has no such config or task version.');
    const chosen =
      typeof selected === 'string' ? selected : (selected.get(agent) ?? latest.get(agent) ?? null);
    if (chosen && hidden.has(chosen))
      throw new BadRequestException('Restore the archived profile first.');
    return chosen;
  };
}
