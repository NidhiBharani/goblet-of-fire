import type { Prisma } from '../generated/prisma/client.js';
import { awaitingGrading } from '../trials/awaits-grading.js';
import { notScored, running, unfinished, waiting } from '../trials/unfinished.js';
import type { ExperimentAnswer, ExperimentTrial } from './experiment.schema.js';

type TrialCounts = NonNullable<ExperimentAnswer['lock']>['trials'];

/**
 * How far the trials of an experiment are. Nothing here says how many passed: that stays hidden
 * until every trial has a result. The transaction must see one moment.
 */
export async function countTrials(
  transaction: Prisma.TransactionClient,
  experimentId: string,
): Promise<TrialCounts> {
  const count = async (which: Prisma.TrialWhereInput) =>
    transaction.trial.count({ where: { AND: [{ run: { experimentId } }, which] } });
  const all = await count({});
  const without = {
    running: await count(running),
    waiting: await count(waiting),
    notScored: await count(notScored),
    cancelled: await count({ state: 'cancelled' }),
  };
  return {
    finished: all - without.running - without.waiting - without.notScored - without.cancelled,
    ...without,
  };
}

/**
 * Ends every trial of an experiment that has no trial result as cancelled, with the attempt it has
 * going. The orchestrator then finds that attempt cancelled and removes its container.
 */
export async function cancelTrials(
  transaction: Prisma.TransactionClient,
  experimentId: string,
): Promise<void> {
  // First the locks: a trial that is just getting its result is seen here with it, or not at all.
  await transaction.$executeRaw`
    SELECT 1 FROM "Trial"
    WHERE "runId" IN (SELECT "id" FROM "Run" WHERE "experimentId" = ${experimentId}::uuid)
      AND "state" NOT IN ('graded', 'fault')
    FOR UPDATE`;
  await transaction.trial.updateMany({
    where: { AND: [{ run: { experimentId } }, unfinished] },
    data: { state: 'cancelled' },
  });
  await transaction.attempt.updateMany({
    where: {
      trial: { state: 'cancelled', run: { experimentId } },
      OR: [{ state: 'running' }, awaitingGrading],
    },
    data: { state: 'cancelled', ending: null, reason: null },
  });
}

/** Every trial of an experiment in its run order, each with where it is and no result. */
export async function readRunOrder(
  database: Prisma.TransactionClient,
  experimentId: string,
): Promise<ExperimentTrial[]> {
  const runs = await database.run.findMany({ where: { experimentId } });
  const numbers = new Map(runs.map(({ id, number }) => [id, number]));
  const trials = await database.trial.findMany({
    where: { run: { experimentId } },
    select: {
      id: true,
      runId: true,
      place: true,
      configVersionId: true,
      profileVersionId: true,
      taskVersionId: true,
      index: true,
      state: true,
    },
    orderBy: { place: 'asc' },
  });
  // By itself: reading it with the trials would name each of them in one query, and they can be many.
  const attempts = await database.attempt.findMany({
    where: { number: 1, trial: { run: { experimentId } } },
    select: { trialId: true, startedAt: true },
  });
  const starts = new Map(attempts.map(({ trialId, startedAt }) => [trialId, startedAt]));
  return trials.map(({ runId, place, ...trial }) => ({
    ...trial,
    place: place ?? 0,
    round: Math.ceil((place ?? 0) / runs.length),
    runNumber: numbers.get(runId ?? '') ?? 0,
    startedAt: starts.get(trial.id)?.toISOString() ?? null,
  }));
}
