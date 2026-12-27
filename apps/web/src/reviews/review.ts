import type { Finding, ReviewCheck, ReviewDetail } from '@goblet/api/reviews';
export const titles = {
  prompt: 'Prompt clarity',
  scoring: 'Scoring precision',
  alignment: 'Prompt and scoring alignment',
};
export const guidance = {
  prompt: 'The task can be completed from the prompt and files alone.',
  scoring: 'Each criterion or grader is clear enough to mark and can both pass and fail.',
  alignment: 'Every request is scored and every criterion or grader has a request.',
};
export type Edit = { path: string; body?: unknown; method?: 'PUT'; success?: () => void };
export function requested(r: ReviewDetail) {
  return [
    ...r.answers.flatMap((a) =>
      a.decision === 'change'
        ? [
            {
              path: '/answers/' + a.check,
              check: a.check,
              reason: a.reason,
              suggestion: a.suggestion,
            },
          ]
        : [],
    ),
    ...r.findings
      .filter((f) => f.decision === 'change' || (!f.decision && r.mode === 'ai_only'))
      .map((f) => ({
        path: '/findings/' + f.id,
        check: f.check,
        reason: f.decisionReason ?? f.reason,
        suggestion: f.replacement ?? f.suggestion,
      })),
  ];
}
export const checkNumber = (check: ReviewCheck) => Object.keys(titles).indexOf(check) + 1;

/**
 * The reason of a finding, with the criterion or check it is about in its own words. The platform
 * names them by the id they have in the task's files.
 */
export function reasonFor({ reason }: Finding, { task }: ReviewDetail): string {
  for (const { id, text } of task?.criteria ?? []) {
    if (reason.startsWith(`criterion ${id} has`))
      return `Criterion “${text}”` + reason.slice(`criterion ${id}`.length);
    if (reason.startsWith(`${id} was marked`)) return `“${text}”` + reason.slice(id.length);
  }
  return reason.replace(/^check (.+) has no verified link/, 'Check “$1” has no verified link');
}

export const sources = { ai: 'AI', platform: 'Platform', reviewer: 'Reviewer' };
export const decisions = { keep: 'Kept as is', change: 'Change requested', dismiss: 'Dismissed' };
