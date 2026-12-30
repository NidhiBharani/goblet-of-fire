import type { TaskGroup } from '@goblet/contracts';
import type { Prisma } from '../generated/prisma/client.js';
import { readChecks } from '../tasks/task-content.js';
import type { Plan } from './plan.js';

/** The same groups supply the grid headings and the grading service. */
export async function taskGroups(database: Prisma.TransactionClient, plan: Plan) {
  const {
    analysis: { groupBy },
    tasks,
  } = plan;
  const versions = await database.taskVersion.findMany({
    where: { id: { in: tasks.map(({ taskVersionId }) => taskVersionId) } },
    select: {
      id: true,
      criteria: groupBy === 'grader',
      checks: groupBy === 'grader',
      steps: groupBy === 'grader' ? { select: { criteria: true, checks: true } } : false,
      task: { select: { measures: true } },
    },
  });
  const byTask = new Map<string, TaskGroup[]>();
  for (const { id, task, checks, criteria, steps } of versions) {
    const groups: TaskGroup[] = [];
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
