import { Prisma } from '../generated/prisma/client.js';
import type { CallTotals } from './trial.schema.js';

interface TrialCallTotals {
  ofTrial: CallTotals;
  ofAttempt: (attemptId: string) => CallTotals;
}

/** What the model calls of a trial add up to, over all its attempts and for each. */
export async function readCallTotals(
  database: Prisma.TransactionClient,
  trialId: string,
): Promise<TrialCallTotals> {
  const groups = await groupCalls(database, { trialId });
  return {
    ofTrial: addUp(groups),
    ofAttempt: (id) => addUp(groups.filter(({ attemptId }) => attemptId === id)),
  };
}

/** What the model calls of each of these attempts add up to. */
export async function readTotalsOfAttempts(
  database: Prisma.TransactionClient,
  attempts: Prisma.AttemptWhereInput,
): Promise<(attemptId: string) => CallTotals> {
  const byAttempt = Map.groupBy(await groupCalls(database, attempts), (group) => group.attemptId);
  return (id) => addUp(byAttempt.get(id) ?? []);
}

async function groupCalls(database: Prisma.TransactionClient, attempt: Prisma.AttemptWhereInput) {
  return database.modelCall.groupBy({
    by: ['attemptId', 'ending'],
    where: { attempt },
    _count: { _all: true, inputTokens: true, outputTokens: true, costUsd: true },
    _sum: { inputTokens: true, outputTokens: true, costUsd: true },
  });
}

function addUp(of: Awaited<ReturnType<typeof groupCalls>>): CallTotals {
  // A call refused over a budget never reached the model, so it is known to have used nothing.
  const reached = of.filter(({ ending }) => ending !== 'refused_over_budget');
  const total = (figure: 'inputTokens' | 'outputTokens' | 'costUsd') =>
    reached.some(({ _count }) => _count[figure] < _count._all)
      ? null
      : Prisma.Decimal.sum(0, ...reached.map(({ _sum }) => _sum[figure] ?? 0)).toNumber();
  return {
    modelCalls: of.reduce((calls, { _count }) => calls + _count._all, 0),
    inputTokens: total('inputTokens'),
    outputTokens: total('outputTokens'),
    costUsd: total('costUsd'),
  };
}
