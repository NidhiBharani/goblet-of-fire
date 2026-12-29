import { z } from 'zod';
import { typedText } from '../typed-text.js';
import { taskParts } from '../trail/trail.schema.js';
import { versionContent, type VersionContent } from '../tasks/task.schema.js';
import { labelSchema, reviewModeSchema } from './label.schema.js';

export const text = typedText.min(1);
export const checkSchema = z.enum(['prompt', 'scoring', 'alignment']);
export const checks = checkSchema.options;
export type ReviewCheck = z.infer<typeof checkSchema>;
export const suggestion = z
  .object({ part: z.enum(taskParts), old: z.string(), new: z.string() })
  .refine((s) => s.old !== s.new && !!(s.old.trim() || s.new.trim()), 'Say what to change.');
export const problem = z.object({ check: checkSchema, reason: text, suggestion });
export const decision = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('keep'), reason: text.optional() }),
  z.object({ decision: z.literal('change'), reason: text, suggestion }),
]);
const finding = z.object({
  id: z.guid(),
  check: checkSchema,
  source: z.enum(['ai', 'oracle', 'platform', 'reviewer']),
  reason: text,
  suggestion: suggestion.nullable(),
  decision: z.enum(['keep', 'change', 'dismiss']).nullable(),
  decisionReason: text.optional(),
  replacement: suggestion.optional(),
});
export type Finding = z.infer<typeof finding>;
const quote = z.object({ file: text.nullable().default(null), words: text });
export const link = quote.extend({ kind: z.enum(['criterion', 'check']), id: text });
export const evidence = z.object({ links: z.array(link), requests: z.array(quote) });
export type Evidence = z.infer<typeof evidence>;
export const aiResult = evidence.extend({
  prompt: text,
  scoring: text,
  alignment: text,
  findings: z.array(problem),
});
export const assign = z.object({ reviewerId: z.guid() });
export const send = z.object({ reviewerId: z.guid().nullish(), evidence: evidence.optional() });
export const reasonSchema = z.object({ reason: text });
export const messageSchema = z.object({ message: text });
export const answerSchema = decision.and(z.object({ evidence: evidence.optional() }));
/** Changes the author put into the private draft, the latest last. Two can be about the same words. */
const applied = z.object({
  path: text,
  part: z.enum(taskParts),
  old: z.string(),
  new: z.string(),
});
export type AppliedChange = z.infer<typeof applied>;
const answer = z
  .object({
    check: checkSchema,
    fromVersionId: z.guid().optional(),
    fromVersion: z.int().optional(),
  })
  .and(decision);
const aiReview = z.object({
  model: text,
  submittedBy: z.object({ id: z.guid(), name: text }).optional(),
  realModel: z.string().nullable(),
  judgeCalibrated: z.boolean(),
  at: z.string(),
  durationMs: z.number().nullable(),
  costUsd: z.number().nullable(),
  answers: z.object({ prompt: text, scoring: text, alignment: text }).nullable(),
  /** Why the review failed, for the author to know whether trying again can help. */
  failure: text.nullable().default(null),
});
export const recordSchema = z.object({
  reassignedAt: z.string().optional(),
  answers: z.array(answer).default([]),
  carried: z.array(answer).default([]),
  findings: z.array(finding).default([]),
  originalEvidence: evidence.optional(),
  links: z.array(link).default([]),
  requests: z.array(quote).default([]),
  applied: z.array(applied).default([]),
  declineReason: text.nullable().default(null),
  messages: z
    .array(z.object({ authorId: z.guid(), name: text, message: text, at: z.string() }))
    .default([]),
  priorAi: aiReview.optional(),
  ai: aiReview.nullable().default(null),
});
export type ReviewRecord = z.infer<typeof recordSchema>;
export type Reviewer = { id: string; name: string };
export type Reviewers = { reviewers: Reviewer[]; message: string | null };
export const summarySchema = z.object({
  id: z.string(),
  taskId: z.string(),
  taskSetId: z.guid(),
  taskSetName: z.string(),
  versionId: z.string(),
  authorId: z.string(),
  reviewerId: z.string().nullable(),
  mode: reviewModeSchema,
  state: z.string(),
  outcome: z.string().nullable(),
  name: z.string(),
  key: z.string(),
  number: z.int(),
  createdAt: z.string(),
  assignedAt: z.string(),
  updatedAt: z.string(),
  author: z.string(),
  reviewer: z.string().nullable(),
  mine: z.boolean(),
});
export type ReviewSummary = z.infer<typeof summarySchema>;
const checkOutcome = z.enum([
  'approved',
  'change_requested',
  'no_issue',
  'issue_found',
  'issue_dismissed',
  'not_finished',
]);
export type CheckOutcome = z.infer<typeof checkOutcome>;
export const reviewDetailSchema = summarySchema.extend(recordSchema.shape).extend({
  review: labelSchema,
  aiCalls: z.int(),
  answersHidden: z.boolean(),
  task: versionContent.optional(),
  previousId: z.string().nullable(),
  previousNumber: z.int().nullable(),
  changes: z.array(z.object({ part: z.enum(taskParts), old: z.unknown(), new: z.unknown() })),
  undecided: z.array(z.string()),
  /** How each check ended. It says nothing of the answers, so everyone who sees the review sees it. */
  outcomes: z.array(z.object({ check: checkSchema, outcome: checkOutcome })),
});
export type ReviewDetail = z.infer<typeof reviewDetailSchema>;
export * from './label.schema.js';

/** Check names and criterion ids need only be unique inside their own assessment. */
export function reviewTargets(task: VersionContent) {
  const assessments = [...task.steps, task];
  const targets = assessments.flatMap((a, index) => [
    ...a.checks.map((c) => ({ kind: 'check' as const, id: c.name, words: c.name, index })),
    ...a.criteria.map((c) => ({ kind: 'criterion' as const, id: c.id, words: c.text, index })),
  ]);
  return targets.map((t) => {
    const duplicate = targets.some(
      (other) => other.kind === t.kind && other.id === t.id && other.index !== t.index,
    );
    const label = t.index === task.steps.length ? 'Task' : 'Step ' + String(t.index + 1);
    return { ...t, id: duplicate ? label + ' / ' + t.id : t.id };
  });
}
