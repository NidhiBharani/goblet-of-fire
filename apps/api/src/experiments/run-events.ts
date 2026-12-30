import { z } from 'zod';
import type {
  Prisma,
  PauseReason as StoredPauseReason,
  RunEvent as StoredRunEvent,
} from '../generated/prisma/client.js';
import { spendingCapSchema } from './plan.js';
import type { PauseReason, RunEvent } from './run-event.schema.js';

export const pauseReasons: Record<StoredPauseReason, PauseReason> = {
  by_hand: 'paused by hand',
  config_unavailable: 'config unavailable',
  project_budget: 'project_budget',
  spending_cap: 'spending cap reached',
  proxy_link: 'proxy link not reachable',
};

const trialsChange = z.object({ from: z.number(), to: z.number() });
const capChange = z.object({ from: spendingCapSchema.nullable(), to: spendingCapSchema });

const names = {
  by: { select: { name: true } },
  trial: {
    select: {
      id: true,
      configVersion: { select: { config: { select: { name: true } } } },
      taskVersion: { select: { task: { select: { name: true } } } },
    },
  },
} satisfies Prisma.RunEventInclude;
type Row = Prisma.RunEventGetPayload<{ include: typeof names }>;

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
    include: names,
    orderBy: [{ at: 'asc' }, { id: 'asc' }],
  });
  const events: RunEvent[] = [];
  const limits = new RateLimits();
  for (const row of rows) {
    if (row.type === 'rate_limited') events.push(...limits.add(row));
    else events.push(describe(row, row.type));
  }
  return events;
}

type RateLimited = Extract<RunEvent, { type: 'rate_limited' }>;

/** The latest event of each model, with the trials in it. */
class RateLimits {
  private readonly latest = new Map<
    string,
    { event: RateLimited; end: number; trialIds: Set<string> }
  >();

  /** Gives a new event, or nothing when the wait belongs to the event before it. */
  add({ id, at, trialId, model, lastedMs }: StoredRunEvent): RateLimited[] {
    const waited = { trialId: present(trialId), model: present(model), ms: present(lastedMs) };
    const start = at.getTime();
    const end = start + waited.ms;
    const last = this.latest.get(waited.model);
    if (last && start <= last.end) {
      last.end = Math.max(last.end, end);
      last.trialIds.add(waited.trialId);
      last.event.trials = last.trialIds.size;
      last.event.waitedMs = last.end - Date.parse(last.event.at);
      return [];
    }
    const event: RateLimited = {
      type: 'rate_limited',
      id,
      at: at.toISOString(),
      model: waited.model,
      trials: 1,
      waitedMs: waited.ms,
    };
    this.latest.set(waited.model, { event, end, trialIds: new Set([waited.trialId]) });
    return [event];
  }
}

function describe(row: Row, type: Exclude<Row['type'], 'rate_limited'>): RunEvent {
  const ofAll = { id: row.id, at: row.at.toISOString() };
  const by = row.by?.name ?? null;
  switch (type) {
    case 'started':
    case 'cancelled':
      return { type, ...ofAll, by };
    case 'completed':
      return { type, ...ofAll };
    case 'retried':
    case 'not_scored': {
      const { id, configVersion, taskVersion } = present(row.trial);
      const trial = { id, configName: configVersion.config.name, taskName: taskVersion.task.name };
      return { type, ...ofAll, trial, reason: row.reason };
    }
    case 'paused':
      return {
        type,
        ...ofAll,
        by,
        reason: pauseReasons[present(row.pauseReason)],
        ...(row.reason && { detail: row.reason }),
      };
    case 'resumed':
      return { type, ...ofAll, by, proxyLinkAwayMs: row.lastedMs };
    case 'concurrent_trials_changed':
      return { type, ...ofAll, by, ...trialsChange.parse(row.change) };
    case 'spending_cap_changed':
      return { type, ...ofAll, by, ...capChange.parse(row.change) };
  }
}

/** What every event of its type has. */
function present<T>(value: T | null): T {
  if (value === null) throw new Error('A run event lacks a part of its type');
  return value;
}
