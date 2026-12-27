import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Database } from '../database/database.js';
import type { Plan } from './plan.js';

/**
 * The plan with these task versions in place of the earlier ones of the same tasks, and nothing else
 * changed. Only the newest version shown to the engineer can replace the original.
 */
export async function takeNewerTasks(
  database: Database,
  plan: Plan,
  newerTaskVersionIds: string[],
): Promise<Plan> {
  if (newerTaskVersionIds.length === 0) return plan;
  const plannedIds = new Set(plan.tasks.map(({ taskVersionId }) => taskVersionId));
  const versions = await database.taskVersion.findMany({
    where: { id: { in: [...plannedIds, ...newerTaskVersionIds] } },
    select: { id: true, taskId: true, number: true },
  });
  const byId = new Map(versions.map((version) => [version.id, version]));
  const planned = new Map(
    versions.filter(({ id }) => plannedIds.has(id)).map((version) => [version.taskId, version]),
  );
  const inPlaceOf = new Map<string, string>();
  for (const newerId of newerTaskVersionIds) {
    const newer = byId.get(newerId);
    const earlier = newer && planned.get(newer.taskId);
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
  const tasks = await database.task.findMany({
    where: { versions: { some: { id: { in: newerTaskVersionIds } } } },
    select: { versions: { orderBy: { number: 'desc' }, take: 1, select: { id: true } } },
  });
  const newest = new Set(tasks.map(({ versions }) => versions[0]?.id));
  if (newerTaskVersionIds.some((id) => !newest.has(id))) {
    throw new ConflictException(
      'A newer task version is available. Reopen the copy preview to choose again.',
    );
  }
  return {
    ...plan,
    tasks: plan.tasks.map((task) => ({
      ...task,
      taskVersionId: inPlaceOf.get(task.taskVersionId) ?? task.taskVersionId,
    })),
  };
}
