import { reviewTargets } from '@goblet/api/reviews';
import { z } from 'zod';
import type { Evidence, Finding, ReviewCheck, ReviewDetail } from '@goblet/api/reviews';
import { editorSchema } from '../tasks/draft';
import { describe, type Part } from '../tasks/parts';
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
export type RequestedChange = ReturnType<typeof requested>[number];
export const checkNumber = (check: ReviewCheck) => Object.keys(titles).indexOf(check) + 1;

/**
 * The reason of a finding, with the criterion or check it is about in its own words. The platform
 * names them by the id they have in the task's files.
 */
export function reasonFor({ reason }: Finding, { task }: ReviewDetail): string {
  return nameCriteria(
    reason,
    task
      ? reviewTargets(task)
          .filter((t) => t.kind === 'criterion')
          .map((t) => ({ id: t.id, text: t.words }))
      : [],
  );
}
export function nameCriteria(reason: string, criteria: { id: string; text: string }[]): string {
  for (const { id, text } of criteria) {
    if (reason.startsWith(`criterion ${id} has`))
      return `Criterion ${quoted(text)}` + reason.slice(`criterion ${id}`.length);
    if (reason.startsWith(`${id} was marked`) || reason.startsWith(`${id} has no example`))
      return quoted(text) + reason.slice(id.length);
  }
  return reason
    .replace(/^check (.+) has no verified link/, 'Check “$1” has no verified link')
    .replace(/([.?!]”)\.$/, '$1');
}
/** Words inside a sentence, without the full stop that ended them. */
const quoted = (text: string) => `“${text.replace(/\.$/, '')}”`;

/** A part as it was or is. The task gives what the part alone does not say. */
export function asText({ task }: ReviewDetail, part: Part, value: unknown): string {
  const own = z
    .looseObject({ steps: z.array(z.record(z.string(), z.unknown())).optional() })
    .safeParse(value).data;
  const steps = own?.steps?.map((fields, i) => ({ ...task?.steps[i], ...fields })) ?? task?.steps;
  const content = editorSchema.safeParse({ ...task, ...own, steps });
  return content.success ? describe(content.data, part) : JSON.stringify(value);
}

/** What a finding of the platform misses a link for: a criterion or check, or a request. */
export type Unlinked = {
  target?: Pick<Evidence['links'][number], 'kind' | 'id'>;
  request?: Evidence['requests'][number];
};
export function unlinked(f: Finding, { task, requests }: ReviewDetail): Unlinked | undefined {
  if (f.source !== 'platform' || f.check !== 'alignment') return;
  const target = (task ? reviewTargets(task) : []).find(({ kind, id }) =>
    f.reason.startsWith(`${kind} ${id} has no verified link`),
  );
  if (target) return { target };
  const request = requests.find(
    ({ file, words }) => f.reason === `No grader scores “${words}”${file ? ` in ${file}` : ''}.`,
  );
  return request && { request };
}

export const sources = { ai: 'AI', oracle: 'Oracle', platform: 'Platform', reviewer: 'Reviewer' };
export const decisions = { keep: 'Kept as is', change: 'Change requested', dismiss: 'Dismissed' };
