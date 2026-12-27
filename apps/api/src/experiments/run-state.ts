import type { PauseReason, Prisma } from '../generated/prisma/client.js';

interface Pause {
  reason: PauseReason;
  /** Who pauses it. Left out when the platform does. */
  byId?: string;
  /** How long the proxy link has been away, when that is the reason. */
  proxyLinkAwayMs?: number;
}

/** Pauses an experiment that is Running, with its run event. One that is not stays as it is. */
export async function pauseExperiment(
  transaction: Prisma.TransactionClient,
  experimentId: string,
  { reason, byId, proxyLinkAwayMs }: Pause,
): Promise<void> {
  const { count } = await transaction.experiment.updateMany({
    where: { id: experimentId, state: 'running' },
    data: { state: 'paused', pauseReason: reason },
  });
  if (count === 0) return;
  await transaction.runEvent.create({
    data: {
      experimentId,
      type: 'paused',
      pauseReason: reason,
      byId: byId ?? null,
      lastedMs: proxyLinkAwayMs ?? null,
    },
  });
}

interface Resume {
  /** Goes on only if this is still why it is paused. Left out, any reason will do. */
  ifPausedFor?: PauseReason;
  /** Who resumes it. Left out when the platform does. */
  byId?: string;
  /** How long the proxy link was away, when it answers again. */
  proxyLinkAwayMs?: number;
}

/** The same the other way: an experiment that is Paused is Running again. */
export async function resumeExperiment(
  transaction: Prisma.TransactionClient,
  experimentId: string,
  { ifPausedFor, byId, proxyLinkAwayMs }: Resume,
): Promise<void> {
  const { count } = await transaction.experiment.updateMany({
    where: { id: experimentId, state: 'paused', ...(ifPausedFor && { pauseReason: ifPausedFor }) },
    data: { state: 'running', pauseReason: null },
  });
  if (count === 0) return;
  await transaction.runEvent.create({
    data: {
      experimentId,
      type: 'resumed',
      byId: byId ?? null,
      lastedMs: proxyLinkAwayMs ?? null,
    },
  });
}
