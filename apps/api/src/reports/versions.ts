import type { Plan } from '../experiments/plan.js';
import type { Db } from '../trail/sources.js';

export async function taskSets(db: Db, projectId: string, ids: string[]) {
  const sets = await db.taskSetVersion.findMany({
    where: { id: { in: ids }, set: { projectId } },
    select: { id: true, number: true, set: { select: { name: true } } },
  });
  return new Map(sets.map(({ id, number, set }) => [id, { id, number, name: set.name }]));
}

/** One entry per locked task, even if later scoring excluded it. */
export async function reportVersions(db: Db, projectId: string, plan: Plan) {
  const versions = await db.taskVersion.findMany({
    where: { task: { projectId }, id: { in: plan.tasks.map((t) => t.taskVersionId) } },
    select: { id: true, number: true, task: { select: { name: true } } },
  });
  const byId = new Map(versions.map((v) => [v.id, v]));
  return plan.tasks.flatMap(({ taskVersionId }) => {
    const version = byId.get(taskVersionId);
    return version
      ? [{ versionId: version.id, name: version.task.name, number: version.number }]
      : [];
  });
}
