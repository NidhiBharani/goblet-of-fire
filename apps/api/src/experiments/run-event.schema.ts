import { z } from 'zod';
import { spendingCapSchema } from './plan.js';

/** Why an experiment is paused, in the words people read. */
export const pauseReasonSchema = z.enum([
  'paused by hand',
  'config unavailable',
  'project_budget',
  'spending cap reached',
  'proxy link not reachable',
]);
export type PauseReason = z.infer<typeof pauseReasonSchema>;

const ofAll = { id: z.string(), at: z.string() };

/** The name of the person who did it, or null when the platform did. */
const by = z.string().nullable();

const ofTrial = {
  ...ofAll,
  trial: z.object({ id: z.string(), configName: z.string(), taskName: z.string() }),
  /** Why the attempt before it had no score. */
  reason: z.string().nullable(),
};

const runEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('started'), ...ofAll, by }),
  z.object({
    type: z.literal('rate_limited'),
    /** `at` is when the first of the waits began. */
    ...ofAll,
    /** The model asked for. Meanwhile no other trial starts on it. */
    model: z.string(),
    /** How many trials waited at once, or one straight after another. */
    trials: z.number(),
    /** From the beginning of the first wait to the end of the last. */
    waitedMs: z.number(),
  }),
  /** A trial gets a new attempt, because its last one was not scored. */
  z.object({ type: z.literal('retried'), ...ofTrial }),
  /** A trial is over, and is not scored. */
  z.object({ type: z.literal('not_scored'), ...ofTrial }),
  z.object({
    type: z.literal('paused'),
    ...ofAll,
    by,
    reason: pauseReasonSchema,
    /** What to put right, when the platform knows. */
    detail: z.string().optional(),
  }),
  z.object({
    type: z.literal('resumed'),
    ...ofAll,
    by,
    /**
     * How long the proxy link was away, from the first of the faults until it answered. Null when
     * the pause had another reason, or a person did not wait for the answer.
     */
    proxyLinkAwayMs: z.number().nullable(),
  }),
  z.object({
    type: z.literal('concurrent_trials_changed'),
    ...ofAll,
    by,
    from: z.number(),
    to: z.number(),
  }),
  z.object({
    type: z.literal('spending_cap_changed'),
    ...ofAll,
    by,
    /** Null for an experiment that started before there were caps. */
    from: spendingCapSchema.nullable(),
    to: spendingCapSchema,
  }),
  z.object({ type: z.literal('completed'), ...ofAll }),
  z.object({ type: z.literal('cancelled'), ...ofAll, by }),
]);
export type RunEvent = z.infer<typeof runEventSchema>;

export const runEventNames: Record<RunEvent['type'], string> = {
  started: 'Started',
  rate_limited: 'Rate limited',
  retried: 'Retried',
  not_scored: 'Not scored',
  paused: 'Paused',
  resumed: 'Resumed',
  concurrent_trials_changed: 'Concurrent trials changed',
  spending_cap_changed: 'Spending cap changed',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

/** What `GET /api/projects/:projectId/experiments/:experimentId/run-events` answers, in order. */
export const runEventsSchema = z.array(runEventSchema);
