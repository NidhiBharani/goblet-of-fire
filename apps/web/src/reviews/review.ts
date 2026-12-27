import type { ReviewCheck, ReviewDetail } from '@goblet/api/reviews';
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
