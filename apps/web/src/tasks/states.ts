import { aiFailed, type ReviewSummary } from '@goblet/api/reviews';
import type { TaskSummary } from '@goblet/api/task';
import { inWords } from '../ui/words';

export interface Badge {
  tone: 'good' | 'warn' | 'bad' | 'neutral';
  sign?: 'waiting' | 'live' | 'over' | undefined;
  text: string;
}

const versions: Record<string, Badge> = {
  draft: { tone: 'neutral', sign: 'waiting', text: 'Draft' },
  in_review: { tone: 'neutral', sign: 'live', text: 'In review' },
  changes_requested: { tone: 'warn', text: 'Changes requested' },
  accepted: { tone: 'good', text: 'Accepted' },
  not_reviewed: { tone: 'neutral', text: 'Not reviewed' },
  replaced: { tone: 'neutral', sign: 'over', text: 'Replaced' },
};

/** The state of one task version. */
export function versionState(state: string): Badge {
  return versions[state] ?? { tone: 'neutral', text: inWords(state) };
}

/** The state of a task version, which says so when its AI review failed and waits for its author. */
export function standing({ state, review }: Pick<TaskSummary, 'state' | 'review'>): Badge {
  return state === 'in_review' && review.label === aiFailed
    ? reviewState({ state: 'ai_failed', outcome: null })
    : versionState(state);
}

/** Whether a task can be used at its newest version. How it was reviewed is another matter. */
export function taskState(task: TaskSummary): Badge {
  return task.versionId && task.versionId === task.inUseVersionId
    ? { tone: 'good', text: 'Ready' }
    : standing(task);
}

const reviews: Record<string, Badge> = {
  ai_running: { tone: 'neutral', sign: 'live', text: 'AI review in progress' },
  ai_failed: { tone: 'bad', text: 'AI review failed' },
  open: { tone: 'neutral', sign: 'live', text: 'In review' },
  declined: { tone: 'warn', text: 'Declined' },
  withdrawn: { tone: 'neutral', sign: 'over', text: 'Withdrawn' },
};

/** Where a review is, or how it ended. */
export function reviewState({ state, outcome }: Pick<ReviewSummary, 'state' | 'outcome'>): Badge {
  return outcome ? versionState(outcome) : (reviews[state] ?? versionState(state));
}

const work: Record<string, Badge> = {
  waiting: { tone: 'neutral', sign: 'waiting', text: 'Waiting' },
  running: { tone: 'neutral', sign: 'live', text: 'Running' },
  passed: { tone: 'good', text: 'Passed' },
  completed: { tone: 'good', text: 'Completed' },
  failed: { tone: 'bad', text: 'Failed' },
};

/** Where a validation, a rubric test or a pilot trial is. */
export function workState(state: string | undefined): Badge {
  if (state === undefined) return { tone: 'neutral', text: 'Not run' };
  return work[state] ?? { tone: 'neutral', text: inWords(state) };
}
