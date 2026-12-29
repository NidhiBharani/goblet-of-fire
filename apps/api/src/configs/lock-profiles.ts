import { availableTask } from '../tasks/versions.js';
import { BadRequestException } from '@nestjs/common';
import type { HarnessBuild, Prisma } from '../generated/prisma/client.js';
import { configSettingsSchema, type ConfigSettings } from './config.schema.js';
import { checkResources } from './component-support.js';
import { profileCapabilities } from './adapter-settings.js';

type Build = Pick<HarnessBuild, 'name' | 'version'>;
export const profileRequirements = {
  instructions: true,
  skillVersionIds: true,
  seedMemoryVersionId: true,
  seedMemoryVersion: { select: { text: true } },
  profile: { select: { name: true, harnessName: true } },
} as const;
type Profile = Prisma.BehaviourProfileVersionGetPayload<{ select: typeof profileRequirements }>;

export function incompatibleProfile(
  profile: Profile,
  build: Build,
  support: Awaited<ReturnType<typeof profileCapabilities>>,
  use: 'new' | 'published' = 'new',
) {
  const scope = profile.profile.harnessName;
  const seed = profile.seedMemoryVersion;
  let reason;
  if (scope === null && use === 'new') reason = 'This older profile has no single harness.';
  else if (scope !== null && scope !== build.name)
    reason = 'This profile belongs to ' + scope + '.';
  else if (profile.instructions && !support.instructions)
    reason = 'This build cannot load instructions.';
  else if (profile.skillVersionIds.length && !support.skills)
    reason = 'This build cannot load skills.';
  else if (seed && !support.seedMemory) reason = 'This build cannot load seed memory.';
  else if (
    seed &&
    support.maxCharacters !== null &&
    Array.from(seed.text).length > support.maxCharacters
  )
    reason = 'This build limits seed memory to ' + String(support.maxCharacters) + ' characters.';
  return reason ? reason + ' Choose a compatible build, another profile or No profile.' : null;
}

/** New uses require a concrete choice. Historical mappings are read separately. */
export async function lockProfiles(
  database: Prisma.TransactionClient,
  projectId: string,
  profiles: ConfigSettings['profiles'],
  build: Build,
  frozen?: { profileVersionId: string | null } | null,
): Promise<ConfigSettings['profiles']> {
  if (profiles.mode === 'named') {
    const found = await database.behaviourProfileVersion.findUnique({
      where: { id: profiles.profileVersionId, profile: { projectId, archivedAt: null } },
      select: profileRequirements,
    });
    if (!found) throw new BadRequestException('This project has no such profile version.');
    await checkResources(database, projectId, found);
    // A multi-harness legacy profile may continue on its proven publication.
    // It must still be visible in this project and fit this build's capabilities.
    const use = frozen?.profileVersionId === profiles.profileVersionId ? 'published' : 'new';
    const refusal = incompatibleProfile(
      found,
      build,
      await profileCapabilities(database, build),
      use,
    );
    if (refusal) throw new BadRequestException(refusal);
    return profiles;
  }
  if (profiles.mode === 'none') return profiles;
  throw new BadRequestException(
    'Choose one profile version or No profile before saving this config.',
  );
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
    select: { id: true, settings: true, harnessBuild: true },
  });
  const tasks = await database.taskVersion.findMany({
    where: { id: { in: taskVersionIds }, task: availableTask(projectId) },
    select: { id: true },
  });
  const knownTasks = new Set(tasks.map(({ id }) => id));
  const versions = new Map<string, string | null>();
  for (const { id, settings, harnessBuild } of configs) {
    const { profiles } = configSettingsSchema.parse(settings);
    const choice = await lockProfiles(database, projectId, profiles, harnessBuild);
    versions.set(id, choice.mode === 'named' ? choice.profileVersionId : null);
  }
  return (configVersionId: string, taskVersionId: string) => {
    const selected = versions.get(configVersionId);
    if (selected === undefined || !knownTasks.has(taskVersionId))
      throw new BadRequestException('This project has no such config or task version.');
    return selected;
  };
}
