import { BadRequestException } from '@nestjs/common';
import type { Database } from '../database/database.js';
import type { Plan } from './plan.js';

/**
 * The plan with these task versions in place of the earlier ones of the same tasks, and nothing else
 * changed. Throws the reason when one of them is not newer than what the plan names.
 */
export async function takeNewerTasks(
  database: Database,
  plan: Plan,
  newerTaskVersionIds: string[],
): Promise<Plan> {
  if (newerTaskVersionIds.length === 0) return plan;
  const plannedIds = plan.tasks.map(({ taskVersionId }) => taskVersionId);
  const versions = await database.taskVersion.findMany({
    where: { id: { in: [...plannedIds, ...newerTaskVersionIds] } },
    select: { id: true, taskId: true, number: true },
  });
  const byId = new Map(versions.map((version) => [version.id, version]));
  const planned = plannedIds.flatMap((id) => byId.get(id) ?? []);
  const inPlaceOf = new Map<string, string>();
  for (const newerId of newerTaskVersionIds) {
    const newer = byId.get(newerId);
    const earlier = planned.find(({ taskId }) => taskId === newer?.taskId);
    if (!newer || !earlier || newer.number <= earlier.number) {
      throw new BadRequestException(
        'A task version to take is not a newer version of a task in the plan.',
      );
    }
    if (inPlaceOf.has(earlier.id)) {
      throw new BadRequestException('There are two versions to take of one task.');
    }
    inPlaceOf.set(earlier.id, newer.id);
  }
  return {
    ...plan,
    tasks: plan.tasks.map((task) => ({
      ...task,
      taskVersionId: inPlaceOf.get(task.taskVersionId) ?? task.taskVersionId,
    })),
  };
}
