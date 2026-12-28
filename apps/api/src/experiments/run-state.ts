import { Emails } from '../email/emails.js';
import type { PauseReason, Prisma } from '../generated/prisma/client.js';

interface Pause {
  reason: PauseReason;
  detail?: string;
  /** Who pauses it. Left out when the platform does. */
  byId?: string;
}

/** Pauses an experiment that is Running, with its run event. One that is not stays as it is. */
export async function pauseExperiment(
  transaction: Prisma.TransactionClient,
  experimentId: string,
  { reason, byId, detail }: Pause,
): Promise<void> {
  const { count } = await transaction.experiment.updateMany({
    where: { id: experimentId, state: 'running' },
    data: { state: 'paused', pauseReason: reason },
  });
  if (count === 0) return;
  if (reason === 'spending_cap' || reason === 'proxy_link') {
    const item = await transaction.experiment.findUniqueOrThrow({
      where: { id: experimentId },
      include: { owner: true },
    });
    await Emails.queue(transaction, {
      kind: 'experiment_status',
      projectId: item.projectId,
      to: item.owner.email,
      text:
        item.name +
        (reason === 'proxy_link'
          ? ' paused because it cannot reach the proxy link.'
          : ' reached its spending cap.'),
    });
  }
  await transaction.runEvent.create({
    data: {
      experimentId,
      type: 'paused',
      pauseReason: reason,
      reason: detail ?? null,
      byId: byId ?? null,
      at: new Date(),
    },
  });
}

interface Resume {
  /** Goes on only if this is still why it is paused. Left out, any reason will do. */
  ifPausedFor?: PauseReason;
  /** Who resumes it. Left out when the platform does. */
  byId?: string;
  /** A probe is good only for the outage it was checking. */
  firstFaultAt?: Date;
}

/** The same the other way: an experiment that is Paused is Running again. */
export async function resumeExperiment(
  transaction: Prisma.TransactionClient,
  experimentId: string,
  { ifPausedFor, byId, firstFaultAt }: Resume,
): Promise<void> {
  const { count } = await transaction.experiment.updateMany({
    where: {
      id: experimentId,
      state: 'paused',
      ...(ifPausedFor && { pauseReason: ifPausedFor }),
      ...(firstFaultAt && { firstFaultAt }),
    },
    data: { state: 'running', pauseReason: null, providerFaults: 0, firstFaultAt: null },
  });
  if (count === 0) return;
  const at = new Date();
  await transaction.runEvent.create({
    data: {
      experimentId,
      type: 'resumed',
      byId: byId ?? null,
      at,
      lastedMs: firstFaultAt ? at.getTime() - firstFaultAt.getTime() : null,
    },
  });
}
