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
  const calls = await database.modelCall.findMany({
    where: { attempt },
    select: {
      attemptId: true,
      ending: true,
      inputTokens: true,
      cachedInputTokens: true,
      outputTokens: true,
      costUsd: true,
      attempt: {
        select: {
          trial: {
            select: {
              modelEntryVersion: {
                select: {
                  inputPricePerMillion: true,
                  cachedInputPricePerMillion: true,
                  outputPricePerMillion: true,
                },
              },
            },
          },
        },
      },
    },
  });
  return calls.map(
    ({ attemptId, ending, inputTokens, cachedInputTokens, outputTokens, costUsd, attempt }) => {
      const price = attempt.trial.modelEntryVersion;
      const cost =
        costUsd ??
        (price?.inputPricePerMillion &&
        price.outputPricePerMillion &&
        inputTokens !== null &&
        outputTokens !== null
          ? price.inputPricePerMillion
              .times(inputTokens - (cachedInputTokens ?? 0))
              .plus(
                (price.cachedInputPricePerMillion ?? price.inputPricePerMillion).times(
                  cachedInputTokens ?? 0,
                ),
              )
              .plus(price.outputPricePerMillion.times(outputTokens))
              .div(1000000)
          : null);
      return { attemptId, ending, inputTokens, cachedInputTokens, outputTokens, costUsd: cost };
    },
  );
}

function addUp(of: Awaited<ReturnType<typeof groupCalls>>): CallTotals {
  // A call refused over a budget never reached the model, so it is known to have used nothing.
  const reached = of.filter(({ ending }) => ending !== 'refused_over_budget');
  const total = (figure: 'inputTokens' | 'cachedInputTokens' | 'outputTokens' | 'costUsd') =>
    reached.some((call) => call[figure] === null)
      ? null
      : Prisma.Decimal.sum(0, ...reached.map((call) => call[figure] ?? 0)).toNumber();
  return {
    modelCalls: of.length,
    inputTokens: total('inputTokens'),
    ...(reached.some((c) => c.cachedInputTokens !== null) && {
      cachedInputTokens: total('cachedInputTokens'),
    }),
    outputTokens: total('outputTokens'),
    costUsd: total('costUsd'),
  };
}
