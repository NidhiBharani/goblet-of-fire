import { availableTask } from '../tasks/versions.js';
import { judgeChoice, requireJudge } from '../judge/judge-choice.js';
import { BadRequestException } from '@nestjs/common';
import type { Database } from '../database/database.js';
import { comparisonProblem, type Plan } from './plan.js';

/** Throws the reason a plan cannot be saved in a project. What it only lacks is no reason. */
export async function checkPlan(database: Database, projectId: string, plan: Plan): Promise<void> {
  if (plan.analysis.judgeModelEntryId)
    requireJudge(await judgeChoice(database, plan.analysis.judgeModelEntryId));
  const { baselineId, compared, tasks } = plan;
  if (plan.agentIds || plan.analysis.groupBy === 'agent' || compared.some((c) => c.verdictAgentIds))
    throw new BadRequestException(
      'Choose tasks from a published task set version without agent selections or verdicts.',
    );
  const configVersionIds = [
    ...(baselineId === null ? [] : [baselineId]),
    ...compared.map(({ configVersionId }) => configVersionId),
  ];
  const problem = comparisonProblem(plan);
  if (problem) throw new BadRequestException(problem);
  const taskVersionIds = tasks.map(({ taskVersionId }) => taskVersionId);
  const [storedConfigs, storedTasks] = await Promise.all([
    database.configVersion.findMany({
      where: {
        id: { in: configVersionIds },
        ...(plan.matrix ? {} : { modelConfigVersionId: null }),
        config: { projectId, archivedAt: null },
      },
      include: { config: true },
    }),
    database.taskVersion.findMany({
      where: {
        id: { in: taskVersionIds },
        task: availableTask(projectId),
      },
      include: { task: true },
    }),
  ]);

  const configs = findAll(configVersionIds, storedConfigs, 'a config version');
  refuseTwice(configs, ({ config, number }) => `${config.name} v${String(number)}`);
  const planned = findAll(taskVersionIds, storedTasks, 'a task version').map(({ task }) => task);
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
  refuseTwice(planned, ({ name }) => name);
}

/** What each id names, in the order of the ids. */
function findAll<T extends { id: string }>(ids: string[], stored: T[], what: string): T[] {
  const byId = new Map(stored.map((one) => [one.id, one]));
  return ids.map((id) => {
    const found = byId.get(id);
    if (found) return found;
    throw new BadRequestException(`The plan names ${what} that this project does not have.`);
  });
}

function refuseTwice<T extends { id: string }>(all: T[], nameOf: (one: T) => string): void {
  const seen = new Set<string>();
  for (const one of all) {
    if (seen.has(one.id)) throw new BadRequestException(`${nameOf(one)} is in the plan twice.`);
    seen.add(one.id);
  }
}
