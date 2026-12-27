import type { Prisma } from '../generated/prisma/client.js';

/**
 * Whether a trial that waited for a place may begin an attempt: it is in no experiment, or in one
 * that is Running and stays so until the end of the transaction.
 */
export async function mayStart(
  transaction: Prisma.TransactionClient,
  trialId: string,
): Promise<boolean> {
  const experiment = await holdExperiment(transaction, trialId);
  return experiment === null || experiment.state === 'running';
}

/** Whether a trial that is going may begin another attempt. A pause lets it, as it does its first. */
export async function mayTryAgain(
  transaction: Prisma.TransactionClient,
  trialId: string,
): Promise<boolean> {
  await holdExperiment(transaction, trialId);
  return true;
}

/** The experiment of a trial, which nobody else changes until the end of the transaction. */
async function holdExperiment(transaction: Prisma.TransactionClient, trialId: string) {
  await transaction.$executeRaw`
    SELECT 1 FROM "Experiment" WHERE "id" = (
      SELECT "experimentId" FROM "Run" JOIN "Trial" ON "Trial"."runId" = "Run"."id"
      WHERE "Trial"."id" = ${trialId}::uuid
    ) FOR SHARE`;
  const { run } = await transaction.trial.findUniqueOrThrow({
    where: { id: trialId },
    select: { run: { select: { experiment: { select: { id: true, state: true } } } } },
  });
  return run && run.experiment;
}
