import type { Database } from '../database/database.js';
import { holdExperiment } from '../experiments/may-run.js';
import { pauseExperiment, resumeExperiment } from '../experiments/run-state.js';
import type { Prisma, TrialResult } from '../generated/prisma/client.js';
import type { ModelGateway } from './model-gateway.js';

/**
 * Saving an attempt takes the experiment lock first. This orders concurrent endings and the
 * next start. A pause and the attempt that caused it are saved together.
 */
export async function noteAttempt(
  transaction: Prisma.TransactionClient,
  id: string,
  result: TrialResult | null,
  threshold: number,
): Promise<boolean> {
  const experiment = await holdExperiment(transaction, id);
  if (experiment.state !== 'running') return experiment.state !== 'cancelled';
  const fault = result === 'not_scored_provider_fault';
  if (!fault && experiment.providerFaults === 0) return true;
  const providerFaults = fault ? experiment.providerFaults + 1 : 0;
  const firstFaultAt = fault ? (experiment.firstFaultAt ?? new Date()) : null;
  await transaction.experiment.update({ where: { id }, data: { providerFaults, firstFaultAt } });
  if (providerFaults >= threshold) {
    await pauseExperiment(transaction, id, { reason: 'proxy_link' });
  }
  return true;
}

/** One check for all experiments waiting on this proxy link, and none when nobody waits. */
export async function checkProxy(database: Database, gateway: ModelGateway): Promise<void> {
  const paused = await database.experiment.findMany({
    where: { state: 'paused', pauseReason: 'proxy_link' },
    select: { id: true, firstFaultAt: true },
  });
  if (paused.length === 0 || !(await gateway.proxyAnswers())) return;
  for (const { id, firstFaultAt } of paused) {
    if (!firstFaultAt) continue;
    await database.$transaction(async (transaction) =>
      resumeExperiment(transaction, id, { ifPausedFor: 'proxy_link', firstFaultAt }),
    );
  }
}
