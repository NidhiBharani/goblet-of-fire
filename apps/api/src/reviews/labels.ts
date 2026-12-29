import type { Prisma } from '../generated/prisma/client.js';
import { labelSchema, reviewModeSchema, reviewsSchema, type ReviewLabel } from './label.schema.js';

// A replaced version can still be used by a locked run, but is no longer current.
export const inUseStates = ['accepted', 'not_reviewed'];
const releasedStates = [...inUseStates, 'replaced'];

export function versionLabel(
  source: string,
  mode: string,
  state?: { state: string; review: unknown } | null,
): ReviewLabel {
  const status = state?.state ?? 'draft';
  if (state?.review && !['draft', 'not_reviewed'].includes(status))
    return labelSchema.parse({ ...labelSchema.parse(state.review), state: status });
  // A shipped version is accepted with no review of its own, and keeps the mode it came with.
  if (source === 'shipped' && releasedStates.includes(status))
    return {
      state: status,
      mode: reviewModeSchema.parse(mode),
      label: 'came with the platform',
      dismissed: [],
    };
  const ready = ['not_reviewed', 'replaced'].includes(status);
  return labelSchema.parse({
    state: status,
    mode: ready ? 'none' : mode,
    label: ready || mode === 'none' ? 'not reviewed' : 'review not finished',
    dismissed: [],
  });
}
export async function labels(db: Prisma.TransactionClient, ids: string[], stored?: unknown) {
  const locked = reviewsSchema.nullish().parse(stored) ?? [];
  const remaining = ids.filter((id) => !locked.some((r) => r.taskVersionId === id));
  if (!remaining.length) return locked;
  const versions = await db.taskVersion.findMany({
    where: { id: { in: remaining } },
    select: { id: true, source: true, state: true, task: { select: { reviewMode: true } } },
  });
  return [
    ...locked,
    ...versions.map((v) => ({
      taskVersionId: v.id,
      review: versionLabel(v.source, v.task.reviewMode, v.state),
    })),
  ];
}
export const unfinished = (review: ReviewLabel) => !releasedStates.includes(review.state);
/** A replaced version keeps the mode it was accepted with, so only no review leaves it unreviewed. */
export const reviewed = (review: ReviewLabel) =>
  review.state === 'accepted' ||
  (review.state === 'replaced' && (review.mode !== 'none' || !!review.reviewId));
export async function planReviews(
  db: Prisma.TransactionClient,
  projectId: string,
  tasks: { taskVersionId: string }[],
) {
  const { incompleteReview } = await db.project.findUniqueOrThrow({ where: { id: projectId } });
  const reviews = await labels(
    db,
    tasks.map((t) => t.taskVersionId),
  );
  const pending = reviews.filter((t) => unfinished(t.review));
  const names = await db.taskVersion.findMany({
    where: { id: { in: pending.map((t) => t.taskVersionId) } },
    select: { task: { select: { name: true } } },
    orderBy: { task: { name: 'asc' } },
  });
  const message = 'Task review not finished for ' + names.map((v) => v.task.name).join(', ') + '.';
  return {
    reviews,
    blocked:
      pending.length > 0 &&
      (incompleteReview === 'block' || pending.some((t) => t.review.state === 'draft')),
    warn: pending.length > 0 && incompleteReview === 'warn',
    message,
  };
}
