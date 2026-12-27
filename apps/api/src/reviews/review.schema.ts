import { z } from 'zod';
import { typedText } from '../typed-text.js';
import { taskParts } from '../trail/trail.schema.js';
import type { VersionContent } from '../tasks/task.schema.js';
import type { ReviewLabel } from './label.schema.js';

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
  source: z.enum(['ai', 'platform', 'reviewer']),
  reason: text,
  suggestion: suggestion.nullable(),
  decision: z.enum(['keep', 'change', 'dismiss']).nullable(),
  decisionReason: text.optional(),
  replacement: suggestion.optional(),
});
export type Finding = z.infer<typeof finding>;
const quote = z.object({ file: text.nullable().default(null), words: text });
const link = quote.extend({ kind: z.enum(['criterion', 'check']), id: text });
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
const answer = z
  .object({
    check: checkSchema,
    fromVersionId: z.guid().optional(),
    fromVersion: z.int().optional(),
  })
  .and(decision);
export const recordSchema = z.object({
  answers: z.array(answer).default([]),
  carried: z.array(answer).default([]),
  findings: z.array(finding).default([]),
  originalEvidence: evidence.optional(),
  links: z.array(link).default([]),
  requests: z.array(quote).default([]),
  declineReason: text.nullable().default(null),
  messages: z
    .array(z.object({ authorId: z.guid(), name: text, message: text, at: z.string() }))
    .default([]),
  ai: z
    .object({
      model: text,
      realModel: z.string().nullable(),
      judgeCalibrated: z.boolean(),
      at: z.string(),
      durationMs: z.number(),
      costUsd: z.number().nullable(),
      answers: z.object({ prompt: text, scoring: text, alignment: text }).nullable(),
    })
    .nullable()
    .default(null),
});
export type ReviewRecord = z.infer<typeof recordSchema>;
export type Reviewer = { id: string; name: string };
export type Reviewers = { reviewers: Reviewer[]; message: string | null };
export interface ReviewSummary {
  id: string;
  taskId: string;
  versionId: string;
  authorId: string;
  reviewerId: string | null;
  mode: string;
  state: string;
  outcome: string | null;
  name: string;
  key: string;
  number: number;
  createdAt: string;
  updatedAt: string;
  author: string;
  reviewer: string | null;
  mine: boolean;
}
export interface ReviewDetail extends ReviewSummary, ReviewRecord {
  review: ReviewLabel;
  aiCalls: number;
  answersHidden: boolean;
  task?: VersionContent;
  previousId: string | null;
  changes: { part: string; old: unknown; new: unknown }[];
  undecided: string[];
}
export * from './label.schema.js';
