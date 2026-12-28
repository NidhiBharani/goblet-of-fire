import type { ConfigChange, ConfigVersionAnswer } from '../configs/config.schema.js';
import type { Prisma } from '../generated/prisma/client.js';
import { readConfigVersions } from '../configs/config-versions.js';
import { editablePlan, type Plan } from './plan.js';

/** Keep the recorded choice for the first save, without copying the old participants
 * or creating a config version merely because a draft or setup was copied. */
export async function reusedPlan(db: Prisma.TransactionClient, projectId: string, source: Plan) {
  const plan = editablePlan(source);
  if (source.sourceProfiles) return { ...plan, sourceProfiles: source.sourceProfiles };
  if (!source.agentIds?.length) return plan;
  const ids = source.compared.map((c) => c.configVersionId);
  if (source.baselineId) ids.push(source.baselineId);
  const configs = await readConfigVersions(db, { id: { in: ids }, config: { projectId } });
  for (const config of configs) {
    const issue = await draftProfile(db, projectId, source, config);
    const choice = issue?.change?.settings.profiles;
    if (choice?.mode === 'named') {
      plan.sourceProfiles ??= {};
      plan.sourceProfiles[config.versionId] = choice.profileVersionId;
    }
  }
  return plan;
}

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
  const carried = held ? original.sourceProfiles?.[versionId] : undefined;
  const ids = carried ? [carried] : [...new Set(applicable.map((v) => v.profileVersionId))];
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
    (carried ||
      (participants?.length &&
        participants.every((id) => applicable.some((v) => v.agentId === id))))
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
