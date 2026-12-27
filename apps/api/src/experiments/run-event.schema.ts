import { z } from 'zod';

const at = z.string();

const ofTrial = {
  at,
  trial: z.object({ id: z.string(), configName: z.string(), taskName: z.string() }),
  /** Why the attempt before it had no score. */
  reason: z.string().nullable(),
};

const runEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('started'), at }),
  z.object({
    type: z.literal('rate_limited'),
    /** When the first of the waits began. */
    at,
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
  z.object({ type: z.literal('completed'), at }),
]);
export type RunEvent = z.infer<typeof runEventSchema>;

/** What `GET /api/projects/:projectId/experiments/:experimentId/events` answers, in order. */
export const runEventsSchema = z.array(runEventSchema);
