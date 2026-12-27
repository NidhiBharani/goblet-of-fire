import { trialSpend } from '../experiments/spend.js';
import { Prisma } from '../generated/prisma/client.js';
import type { CallTotals } from './trial.schema.js';

interface TrialCallTotals {
  ofTrial: CallTotals;
  ofAttempt: (attemptId: string) => CallTotals;
}

/**
 * What the model calls of a trial add up to, over all its attempts and for each. In an experiment a
 * call with no reported cost is priced as the experiment's own figures price it.
 */
export async function readCallTotals(
  database: Prisma.TransactionClient,
  trialId: string,
  experimentId: string | undefined,
): Promise<TrialCallTotals> {
  const groups = await groupCalls(database, { trialId });
  const ofAttempt = (id: string) => addUp(groups.filter(({ attemptId }) => attemptId === id));
  if (experimentId === undefined) return { ofTrial: addUp(groups), ofAttempt };
  const spend = await trialSpend(database, experimentId, trialId);
  return {
    ofTrial: { ...addUp(groups), costUsd: spend(null) },
    ofAttempt: (id) => ({ ...ofAttempt(id), costUsd: spend(id) }),
  };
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
