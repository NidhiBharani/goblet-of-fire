import type { Prisma } from '../generated/prisma/client.js';
import type { RunEvent } from './run-event.schema.js';

/**
 * What happened to an experiment while it ran, in order. Each model call that waited on a rate
 * limit is a row, and there can be hundreds: waits on one model that overlap are one event here.
 */
export async function readRunEvents(
  database: Prisma.TransactionClient,
  experimentId: string,
): Promise<RunEvent[]> {
  const rows = await database.runEvent.findMany({
    where: { experimentId },
    include: {
      trial: {
        select: {
          id: true,
          configVersion: { select: { config: { select: { name: true } } } },
          taskVersion: { select: { task: { select: { name: true } } } },
        },
      },
    },
    orderBy: [{ at: 'asc' }, { id: 'asc' }],
  });
  const events: RunEvent[] = [];
  /** The latest event of each model, with the trials in it. */
  const limits = new Map<string, { event: RateLimited; end: number; trialIds: Set<string> }>();
  for (const { type, at: date, trial, reason, model, waitedMs } of rows) {
    const at = date.toISOString();
    if (type === 'started' || type === 'completed') {
      events.push({ type, at });
    } else if (type === 'rate_limited') {
      if (!trial || model === null || waitedMs === null) continue;
      const start = date.getTime();
      const end = start + waitedMs;
      const last = limits.get(model);
      if (last && start <= last.end) {
        last.end = Math.max(last.end, end);
        last.trialIds.add(trial.id);
        last.event.trials = last.trialIds.size;
        last.event.waitedMs = last.end - Date.parse(last.event.at);
      } else {
        const event: RateLimited = { type, at, model, trials: 1, waitedMs };
        limits.set(model, { event, end, trialIds: new Set([trial.id]) });
        events.push(event);
      }
    } else if (trial) {
      const { id, configVersion, taskVersion } = trial;
      const names = { configName: configVersion.config.name, taskName: taskVersion.task.name };
      events.push({ type, at, trial: { id, ...names }, reason });
    }
  }
  return events;
}

type RateLimited = Extract<RunEvent, { type: 'rate_limited' }>;
