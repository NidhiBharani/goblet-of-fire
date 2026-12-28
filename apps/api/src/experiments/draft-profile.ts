import type { ConfigChange, ConfigVersionAnswer } from '../configs/config.schema.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { Plan } from './plan.js';

/**
 * Only a choice recorded for every participant in the original draft can be
 * carried forward. A missing mapping used to fall back to a live lookup.
 * Saving, never reading or starting, can make the explicit config version.
 */
export async function draftProfile(
  db: Prisma.TransactionClient,
  projectId: string,
  original: Plan,
  config: ConfigVersionAnswer,
): Promise<{ message: string; change?: ConfigChange } | null> {
  const { settings, versionId, number, harnessBuildId, modelEntryId } = config;
  const { profiles } = settings;
  if (profiles.mode !== 'each_agents_own') return null;
  const held =
    original.baselineId === versionId ||
    original.compared.some((c) => c.configVersionId === versionId);
  const participants = held ? original.agentIds : undefined;
  const applicable = participants?.length
    ? profiles.versions.filter((v) => participants.includes(v.agentId))
    : profiles.versions;
  const ids = [...new Set(applicable.map((v) => v.profileVersionId))];
  const versions = await db.behaviourProfileVersion.findMany({
    where: { id: { in: ids }, profile: { projectId } },
    select: { id: true, number: true, profile: { select: { name: true } } },
  });
  const names = new Map(versions.map((v) => [v.id, v.profile.name + ' v' + String(v.number)]));
  const recorded = ids.map((id) => names.get(id) ?? 'Unavailable profile').join(', ');
  const prefix = 'v' + String(number);
  const [profileVersionId] = ids;
  if (
    profileVersionId &&
    ids.length === 1 &&
    names.has(profileVersionId) &&
    participants?.length &&
    participants.every((id) => applicable.some((v) => v.agentId === id))
  ) {
    return {
      message:
        prefix +
        ' used ' +
        recorded +
        '. Save the draft to keep this profile in a new config version.',
      change: {
        configVersionId: versionId,
        harnessBuildId,
        modelEntryId,
        settings: { ...settings, profiles: { mode: 'named', profileVersionId } },
        reason: 'Keep the profile version recorded in the earlier draft.',
      },
    };
  }
  return {
    message:
      prefix +
      (recorded ? ' recorded ' + recorded + '.' : ' has no recorded profile version.') +
      ' Choose a config version with one profile or No profile before starting.',
  };
}
