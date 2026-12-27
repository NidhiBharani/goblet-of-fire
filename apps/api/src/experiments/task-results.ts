import type { Prisma } from '../generated/prisma/client.js';
import type { Plan } from './plan.js';
import type { TaskResults } from './results.schema.js';

/** A completed experiment's tasks and their trials. The trace stays on the trial's own route. */
export async function readTaskResults(
  database: Prisma.TransactionClient,
  experimentId: string,
  plan: Plan,
): Promise<TaskResults> {
  const trials = await database.trial.findMany({
    where: { run: { experimentId } },
    select: {
      id: true,
      index: true,
      place: true,
      configVersionId: true,
      taskVersionId: true,
      taskVersion: { select: { task: { select: { name: true } } } },
      attempts: {
        select: { number: true, ending: true, reason: true },
        orderBy: { number: 'asc' },
      },
    },
    orderBy: { place: 'asc' },
  });
  const byTask = Map.groupBy(trials, (trial) => trial.taskVersionId);
  return plan.tasks.map(({ taskVersionId }) => {
    const ofTask = byTask.get(taskVersionId);
    const first = ofTask?.[0];
    if (!ofTask || !first) throw new Error('A completed task has no trials');
    const byConfig = Map.groupBy(ofTask, (trial) => trial.configVersionId);
    const configs = Array.from(byConfig, ([configVersionId, rows]) => {
      const trials = rows.map(({ id, index, place, attempts }) => {
        const result = attempts.at(-1)?.ending;
        if (!result || place === null)
          throw new Error('An experiment trial has no result or place');
        return { id, index, place, result, attempts };
      });
      return {
        configVersionId,
        notScored: trials.filter(({ result }) => result.startsWith('not_scored_')).length,
        awaitingDiagnosis: trials.filter(({ result }) => result === 'failed_awaiting_diagnosis')
          .length,
        trials,
      };
    });
    return { taskVersionId, name: first.taskVersion.task.name, configs };
  });
}
