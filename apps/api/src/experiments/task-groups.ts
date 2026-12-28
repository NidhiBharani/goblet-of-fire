import type { TaskGroup } from '@goblet/contracts';
import type { Prisma } from '../generated/prisma/client.js';
import { readChecks } from '../tasks/task-content.js';
import type { Plan } from './plan.js';

export const agentGroup = (group: string): TaskGroup => ({ grouping: 'agent', group });

/** The same groups supply the grid headings and the grading service. A planned agent
 * comparison still needs its tasks when the plan groups the grid another way. */
export async function taskGroups(database: Prisma.TransactionClient, plan: Plan) {
  const {
    analysis: { groupBy },
    compared,
    tasks,
  } = plan;
  const planned = new Set(compared.flatMap(({ verdictAgentIds }) => verdictAgentIds ?? []));
  const versions = await database.taskVersion.findMany({
    where: { id: { in: tasks.map(({ taskVersionId }) => taskVersionId) } },
    select: {
      id: true,
      criteria: groupBy === 'grader',
      checks: groupBy === 'grader',
      steps: groupBy === 'grader' ? { select: { criteria: true, checks: true } } : false,
      task: { select: { agentId: true, measures: true } },
    },
  });
  const byTask = new Map<string, TaskGroup[]>();
  for (const { id, task, checks, criteria, steps } of versions) {
    const groups: TaskGroup[] = [];
    if (task.agentId && (groupBy === 'agent' || planned.has(task.agentId)))
      groups.push(agentGroup(task.agentId));
    if (groupBy === 'measure') groups.push({ grouping: groupBy, group: task.measures });
    if (groupBy === 'grader') {
      const rules = [...steps, { criteria, checks }];
      if (rules.some((r) => Array.isArray(r.criteria) && r.criteria.length))
        groups.push({ grouping: groupBy, group: 'rubric' });
      const types = new Set(rules.flatMap((r) => readChecks(r.checks).map(({ type }) => type)));
      for (const group of types) groups.push({ grouping: groupBy, group });
    }
    byTask.set(id, groups);
  }
  const counts = new Map<string, TaskGroup & { tasks: number; mainTasks: number }>();
  for (const { taskVersionId, main } of tasks) {
    for (const group of byTask.get(taskVersionId) ?? []) {
      const key = `${group.grouping} ${group.group}`;
      const count = counts.get(key) ?? { ...group, tasks: 0, mainTasks: 0 };
      count.tasks += 1;
      if (main) count.mainTasks += 1;
      counts.set(key, count);
    }
  }
  return { byTask, counts: [...counts.values()] };
}
