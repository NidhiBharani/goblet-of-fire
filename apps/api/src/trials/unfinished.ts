import type { Prisma } from '../generated/prisma/client.js';
import { awaitingGrading } from './awaits-grading.js';

/** The trials that wait for their first or their next attempt. */
export const waiting = {
  state: { in: ['planned', 'queued'] },
} satisfies Prisma.TrialWhereInput;

/** The trials that have an attempt going, or one that is still to be graded. */
export const running = {
  OR: [
    { state: 'running' },
    { state: { in: ['completed', 'timed_out'] }, attempts: { some: awaitingGrading } },
  ],
} satisfies Prisma.TrialWhereInput;

/** The trials that have no trial result yet. */
export const unfinished = { OR: [waiting, running] } satisfies Prisma.TrialWhereInput;

/**
 * The unfinished trials that are on the queue, or should be. One of an experiment is `planned` until
 * the orchestrator gives it a place, and one outside any run is queued at once.
 */
export const handedOver = {
  AND: [unfinished, { NOT: { state: 'planned', runId: { not: null } } }],
} satisfies Prisma.TrialWhereInput;

/** The trials whose result is one of the Not scored ones. Only the last attempt decides it. */
export const notScored = {
  state: { in: ['fault', 'graded'] },
  attempts: {
    every: {
      ending: {
        in: [
          'not_scored_provider_fault',
          'not_scored_container_fault',
          'not_scored_settings_mismatch',
          'not_scored_judge_fault',
        ],
      },
    },
  },
} satisfies Prisma.TrialWhereInput;
