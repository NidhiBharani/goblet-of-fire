import { exhausted } from './project-budget.js';
import type { Prisma } from '../generated/prisma/client.js';
import { running } from '../trials/unfinished.js';
import { spendingCapSchema } from './plan.js';
import { pauseExperiment } from './run-state.js';
import { readSpend } from './spend.js';

/** The experiment is locked before any of its trials, as for a cancel. */
export async function holdExperiment(transaction: Prisma.TransactionClient, id: string) {
  await transaction.$executeRaw`
    SELECT 1 FROM "Experiment" WHERE "id" = ${id}::uuid FOR UPDATE`;
  return transaction.experiment.findUniqueOrThrow({
    where: { id },
    select: {
      state: true,
      projectId: true,
      pauseReason: true,
      providerFaults: true,
      firstFaultAt: true,
      concurrentTrials: true,
      spendingCap: true,
    },
  });
}

/**
 * Check before hand-off, and again when a place on the queue turns into a first attempt.
 * A pause, another call or a change of concurrent trials may have come in between.
 */
export async function mayStart(
  transaction: Prisma.TransactionClient,
  experimentId: string,
): Promise<boolean> {
  const experiment = await holdExperiment(transaction, experimentId);
  if (experiment.state !== 'running') return false;
  if (await exhausted(transaction, experiment.projectId)) {
    await pauseExperiment(transaction, experimentId, { reason: 'project_budget' });
    return false;
  }
  const cap = spendingCapSchema.nullable().parse(experiment.spendingCap);
  if (cap && (await readSpend(transaction, experimentId)).reaches(cap)) {
    await pauseExperiment(transaction, experimentId, { reason: 'spending_cap' });
    return false;
  }
  if (experiment.concurrentTrials === null) return true;
  const going = await transaction.trial.count({
    where: { AND: [running, { run: { experimentId } }] },
  });
  return going < experiment.concurrentTrials;
}

/** A trial that has started can finish during a manual or spending cap pause. */
export async function mayTryAgain(
  transaction: Prisma.TransactionClient,
  experimentId: string,
): Promise<boolean> {
  const experiment = await holdExperiment(transaction, experimentId);
  return (
    experiment.state !== 'cancelled' &&
    experiment.pauseReason !== 'proxy_link' &&
    experiment.pauseReason !== 'config_unavailable'
  );
}
