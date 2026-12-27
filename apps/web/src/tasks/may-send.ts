import type { SessionAnswer } from '@goblet/api/account';
import type { TaskVersionAnswer } from '@goblet/api/task';
import { holds } from '../access/session';

/** Whether the person can send this version to a review, or change the one it is in. */
export function maySend(
  session: SessionAnswer | undefined,
  projectId: string,
  { reviewMode, state, authorId }: TaskVersionAnswer,
): boolean {
  return (
    reviewMode !== 'none' &&
    ['draft', 'in_review'].includes(state) &&
    holds(session, 'review.assign', projectId, authorId)
  );
}
