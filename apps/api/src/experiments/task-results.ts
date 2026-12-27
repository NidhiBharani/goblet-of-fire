import { effectiveResult, resultFields } from '../trials/effective-result.js';
import { labels } from '../reviews/labels.js';
import { officialScore, scoringTasks } from '../judge/score-versions.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { Plan } from './plan.js';
import type { TaskResults } from './results.schema.js';

/** A completed experiment's tasks and their trials. The trace stays on the trial's own route. */
export async function readTaskResults(
  database: Prisma.TransactionClient,
  experimentId: string,
  plan: Plan,
): Promise<TaskResults> {
  const scoring = await officialScore(database, experimentId);
  const selected =
    scoring && scoring.number > 1 ? await scoringTasks(database, plan, scoring) : null;
  const trials = await database.trial.findMany({
    where: { run: { experimentId } },
    select: {
      id: true,
      index: true,
      place: true,
      configVersionId: true,
      taskVersionId: true,
      taskVersion: { select: { task: { select: { name: true } } } },
      ...resultFields(scoring?.number ?? 1),
      attempts: {
        select: { number: true, ending: true, reason: true },
        orderBy: { number: 'asc' },
      },
    },
    orderBy: { place: 'asc' },
  });
  const { taskReviews } = await database.experiment.findUniqueOrThrow({
    where: { id: experimentId },
    select: { taskReviews: true },
  });
  const reviews = await labels(
    database,
    plan.tasks.map((t) => t.taskVersionId),
    taskReviews,
  );
  const byTask = Map.groupBy(trials, (trial) => trial.taskVersionId);
  return plan.tasks
    .filter((t) => !selected || selected.has(t.taskVersionId))
    .map(({ taskVersionId }) => {
      const ofTask = byTask.get(taskVersionId);
      const first = ofTask?.[0];
      if (!ofTask || !first) throw new Error('A completed task has no trials');
      const byConfig = Map.groupBy(ofTask, (trial) => trial.configVersionId);
      const configs = Array.from(byConfig, ([configVersionId, rows]) => {
        const trials = rows.map(({ id, index, place, attempts, scores, diagnoses }) => {
          const result = effectiveResult(attempts.at(-1)?.ending, scores[0], diagnoses[0]);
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
      const review = reviews.find((r) => r.taskVersionId === taskVersionId)?.review;
      if (!review) throw new Error('Missing task review');
      return { taskVersionId, review, name: first.taskVersion.task.name, configs };
    });
}
