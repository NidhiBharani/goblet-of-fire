import { availableTask } from '../tasks/versions.js';
import { judgeChoice, requireJudge } from '../judge/judge-choice.js';
import { BadRequestException } from '@nestjs/common';
import type { Database } from '../database/database.js';
import type { Plan } from './plan.js';

/** Throws the reason a plan cannot be saved in a project. What it only lacks is no reason. */
export async function checkPlan(database: Database, projectId: string, plan: Plan): Promise<void> {
  if (plan.analysis.judgeModelEntryId)
    requireJudge(await judgeChoice(database, plan.analysis.judgeModelEntryId));
  const taskVersionIds = plan.tasks.map(({ taskVersionId }) => taskVersionId);
  const versions = await database.taskVersion.findMany({
    where: { id: { in: taskVersionIds }, task: availableTask(projectId) },
    include: { task: true },
  });
  const byId = new Map(versions.map((version) => [version.id, version.task]));
  const planned = taskVersionIds.map((id) => {
    const task = byId.get(id);
    if (task) return task;
    throw new BadRequestException('The plan names a task version that this project does not have.');
  });
  const set =
    plan.taskSetVersionId &&
    (await database.taskSetVersion.findFirst({
      where: { id: plan.taskSetVersionId, set: { projectId, archivedAt: null, disabled: false } },
    }));
  if (
    (plan.taskSetVersionId && !set) ||
    taskVersionIds.some((id) => !set || !set.taskVersionIds.includes(id))
  )
    throw new BadRequestException('Choose tasks from the named task set version.');
  // By the task, so that two versions of one task are refused too.
  const seen = new Set<string>();
  for (const { id, name } of planned) {
    if (seen.has(id)) throw new BadRequestException(name + ' is in the plan twice.');
    seen.add(id);
  }
}
