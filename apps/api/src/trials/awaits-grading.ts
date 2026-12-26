import type { Attempt, Prisma } from '../generated/prisma/client.js';

/**
 * The attempts that have ended and are still to be graded: those that finished, and those that
 * reached a limit. No other ending is graded (docs/prd/rules.md).
 */
export const awaitingGrading = {
  state: { in: ['completed', 'timed_out'] },
  OR: [{ ending: null }, { ending: 'failed_out_of_budget' }],
} satisfies Prisma.AttemptWhereInput;

/** Whether an attempt is one of `awaitingGrading`. */
export function awaitsGrading({ state, ending }: Pick<Attempt, 'state' | 'ending'>): boolean {
  return (
    (state === 'completed' || state === 'timed_out') &&
    (ending === null || ending === 'failed_out_of_budget')
  );
}
