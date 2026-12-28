import { judgeChoice, requireJudge } from '../judge/judge-choice.js';
import { BadRequestException } from '@nestjs/common';
import type { Database } from '../database/database.js';
import type { Plan } from './plan.js';
import { eligibleAgents } from './review-plan.js';

/** Throws the reason a plan cannot be saved in a project. What it only lacks is no reason. */
export async function checkPlan(database: Database, projectId: string, plan: Plan): Promise<void> {
  if (plan.analysis.judgeModelEntryId)
    requireJudge(await judgeChoice(database, plan.analysis.judgeModelEntryId));
  const { baselineId, compared, agentIds, tasks } = plan;
  const configVersionIds = [
    ...(baselineId === null ? [] : [baselineId]),
    ...compared.map(({ configVersionId }) => configVersionId),
  ];
  const taskVersionIds = tasks.map(({ taskVersionId }) => taskVersionId);
  const [storedConfigs, storedAgents, storedTasks] = await Promise.all([
    database.configVersion.findMany({
      where: { id: { in: configVersionIds }, config: { projectId, archivedAt: null } },
      include: { config: true },
    }),
    database.agent.findMany({ where: { id: { in: agentIds }, archivedAt: null, projectId } }),
    database.taskVersion.findMany({
      where: {
        id: { in: taskVersionIds },
        task: {
          projectId,
          archivedAt: null,
          OR: [{ agentId: null }, { agent: { archivedAt: null } }],
        },
      },
      include: { task: { include: { agent: true } } },
    }),
  ]);

  const configs = findAll(configVersionIds, storedConfigs, 'a config version');
  refuseTwice(configs, ({ config, number }) => `${config.name} v${String(number)}`);
  const agents = findAll(agentIds, storedAgents, 'an agent');
  refuseTwice(agents, ({ name }) => name);
  const planned = findAll(taskVersionIds, storedTasks, 'a task version').map(({ task }) => task);
  const set =
    plan.taskSetVersionId &&
    (await database.taskSetVersion.findFirst({
      where: { id: plan.taskSetVersionId, set: { projectId } },
    }));
  if (
    (plan.taskSetVersionId && !set) ||
    taskVersionIds.some((id) => !set || !set.taskVersionIds.includes(id))
  )
    throw new BadRequestException('Choose tasks from the named task set version.');
  // By the task, so that two versions of one task are refused too.
  refuseTwice(planned, ({ name }) => name);
  for (const { name, agent } of planned) {
    if (!agent || agents.some(({ id }) => id === agent.id)) continue;
    throw new BadRequestException(
      `${name} is a task of ${agent.name}, which the plan does not cover.`,
    );
  }
  const eligible = eligibleAgents(
    plan,
    storedTasks.map(({ id, task }) => ({ versionId: id, agent: task.agent })),
  );
  for (const { verdictAgentIds = [] } of compared) {
    const chosen = findAll(verdictAgentIds, agents, 'a chosen agent');
    refuseTwice(chosen, ({ name }) => name);
    for (const { id, name } of chosen) {
      if (!eligible.includes(id)) {
        throw new BadRequestException(
          `A verdict for ${name} needs at least 10 main tasks of its own.`,
        );
      }
    }
  }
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
