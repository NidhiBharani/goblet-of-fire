import type { Plan } from '../experiments/plan.js';
import type { Db } from '../trail/sources.js';

/** The trial records the choice, including No profile. Never resolve a config again. */
export const profileSelection = {
  select: { id: true, number: true, profile: { select: { name: true } } },
} as const;

export function recordedProfile(
  version: { id: string; number: number; profile: { name: string } } | null,
) {
  return version && { versionId: version.id, name: version.profile.name, number: version.number };
}

export async function taskSets(db: Db, projectId: string, ids: string[]) {
  const sets = await db.taskSetVersion.findMany({
    where: { id: { in: ids }, set: { projectId } },
    select: { id: true, number: true, set: { select: { name: true } } },
  });
  return new Map(sets.map(({ id, number, set }) => [id, { id, number, name: set.name }]));
}

/** One entry per locked task, even if later scoring excluded it. Old publications
 * can be filled in from these same trial references without touching their figures. */
export async function reportVersions(db: Db, projectId: string, experimentId: string, plan: Plan) {
  const choices = await db.trial.findMany({
    where: { projectId, run: { experimentId } },
    distinct: ['taskVersionId', 'configVersionId'],
    select: {
      taskVersionId: true,
      taskVersion: { select: { number: true, task: { select: { name: true } } } },
      configVersionId: true,
      profileVersion: profileSelection,
    },
  });
  const versions = Map.groupBy(choices, (c) => c.taskVersionId);
  const order = [plan.baselineId, ...plan.compared.map((c) => c.configVersionId)];
  return plan.tasks.flatMap(({ taskVersionId: versionId }) => {
    const rows = versions.get(versionId);
    const task = rows?.[0]?.taskVersion;
    if (!task) return [];
    return [
      {
        versionId,
        name: task.task.name,
        number: task.number,
        configs: rows
          .sort((a, b) => order.indexOf(a.configVersionId) - order.indexOf(b.configVersionId))
          .map(({ configVersionId, profileVersion }) => ({
            configVersionId,
            profile: recordedProfile(profileVersion),
          })),
      },
    ];
  });
}
