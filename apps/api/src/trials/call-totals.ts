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

async function groupCalls(database: Prisma.TransactionClient, attempt: Prisma.AttemptWhereInput) {
  const calls = await database.modelCall.findMany({
    where: { attempt },
    select: {
      attemptId: true,
      ending: true,
      inputTokens: true,
      outputTokens: true,
      costUsd: true,
      attempt: {
        select: {
          trial: {
            select: {
              modelEntryVersion: {
                select: { inputPricePerMillion: true, outputPricePerMillion: true },
              },
            },
          },
        },
      },
    },
  });
  return calls.map(({ attemptId, ending, inputTokens, outputTokens, costUsd, attempt }) => {
    const price = attempt.trial.modelEntryVersion;
    const cost =
      costUsd ??
      (price?.inputPricePerMillion &&
      price.outputPricePerMillion &&
      inputTokens !== null &&
      outputTokens !== null
        ? price.inputPricePerMillion
            .times(inputTokens)
            .plus(price.outputPricePerMillion.times(outputTokens))
            .div(1000000)
        : null);
    return { attemptId, ending, inputTokens, outputTokens, costUsd: cost };
  });
}

function addUp(of: Awaited<ReturnType<typeof groupCalls>>): CallTotals {
  // A call refused over a budget never reached the model, so it is known to have used nothing.
  const reached = of.filter(({ ending }) => ending !== 'refused_over_budget');
  const total = (figure: 'inputTokens' | 'outputTokens' | 'costUsd') =>
    reached.some((call) => call[figure] === null)
      ? null
      : Prisma.Decimal.sum(0, ...reached.map((call) => call[figure] ?? 0)).toNumber();
  return {
    modelCalls: of.length,
    inputTokens: total('inputTokens'),
    outputTokens: total('outputTokens'),
    costUsd: total('costUsd'),
  };
}
