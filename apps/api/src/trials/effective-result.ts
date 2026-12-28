import type { Diagnosis, TrialScore, Prisma } from '../generated/prisma/client.js';
import type { TrialResult } from './trial.schema.js';

export function resultFields(number: number, recorded: boolean | Date = false) {
  return {
    scores: { where: { number }, select: { ending: true, taskVersionId: true, number: true } },
    diagnoses: {
      where:
        recorded instanceof Date
          ? { at: { lte: recorded } }
          : recorded
            ? { afterCompletion: false }
            : {},
      orderBy: { number: 'desc' },
      take: 1,
    },
  } satisfies Prisma.TrialSelect;
}

export function effectiveResult(
  ending: TrialResult | null | undefined,
  score?: Pick<TrialScore, 'ending' | 'taskVersionId' | 'number'> | null,
  diagnosis?: Pick<Diagnosis, 'cause' | 'taskVersionId'>,
): TrialResult | null {
  const result = score?.ending ?? ending ?? null;
  if (!diagnosis || !result) return result;
  if (diagnosis.cause === 'task') {
    if (score && score.number > 1 && score.taskVersionId !== diagnosis.taskVersionId) return result;
    return 'not_scored_task_fault';
  }
  if (diagnosis.cause === 'platform') return 'not_scored_platform_fault';
  return result.startsWith('failed_') && result !== 'failed_awaiting_diagnosis'
    ? result
    : 'failed_diagnosed';
}

export function countsAs(result: TrialResult | null, leaveOut = false) {
  if (!result) return null;
  if (result === 'passed') return 'passed';
  if (result.startsWith('not_scored_') || (leaveOut && result === 'failed_awaiting_diagnosis'))
    return 'not-scored';
  return 'failed';
}

/** A scored experiment trial is evidence for saving a run or deploying the same settings. */
export const scoredTrial = {
  scores: {
    some: {
      ending: {
        notIn: [
          'not_scored_container_fault',
          'not_scored_judge_fault',
          'not_scored_provider_fault',
          'not_scored_settings_mismatch',
        ],
      },
    },
  },
} satisfies Prisma.TrialWhereInput;
