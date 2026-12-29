import type { Prisma } from '../generated/prisma/client.js';
import { awaitingGrading } from './awaits-grading.js';

const savedAttempt = {
  state: { in: ['completed', 'timed_out'] },
  attempts: { some: awaitingGrading },
} satisfies Prisma.TrialWhereInput;

// A rescore never holds or resumes a trial's original job.
const original = { scoreVersion: { number: 1 } } satisfies Prisma.OracleAssessmentWhereInput;
const pending = { ...original, submittedAt: null };
export const waitingForOracle = {
  ...savedAttempt,
  oracleAssessments: { some: pending },
} satisfies Prisma.TrialWhereInput;
export const readyForOracleGrade = {
  ...savedAttempt,
  oracleAssessments: { some: original, none: pending },
} satisfies Prisma.TrialWhereInput;

/** Waiting for a first or subsequent attempt, or for external marks without a worker. */
export const waiting = {
  OR: [{ state: { in: ['planned', 'queued'] } }, waitingForOracle],
} satisfies Prisma.TrialWhereInput;

/** Only active work consumes the experiment's concurrency limit in mayStart. */
export const running = {
  OR: [{ state: 'running' }, { ...savedAttempt, oracleAssessments: { none: pending } }],
} satisfies Prisma.TrialWhereInput;

/** A saved attempt is unfinished until grading commits, including while waiting for marks. */
export const unfinished = {
  OR: [{ state: { in: ['planned', 'queued', 'running'] } }, savedAttempt],
} satisfies Prisma.TrialWhereInput;

/**
 * The unfinished trials that are on the queue, or should be. One of an experiment is `planned` until
 * the orchestrator gives it a place, and one outside any run is queued at once.
 */
export const handedOver = {
  OR: [{ state: 'planned', runId: null }, { state: 'queued' }, running],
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
