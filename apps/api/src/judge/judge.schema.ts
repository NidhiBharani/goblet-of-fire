import { z } from 'zod';
import type { JudgeAgreementResult, RubricResult } from '@goblet/contracts';

import type { replies } from './replies.js';

export interface Marking {
  rubric: RubricResult | null;
  judgeModelEntryId: string;
  realModel: string | null;
  judgeCalibrated: boolean;
}

export interface Judge {
  modelEntryId: string;
  name: string;
  family: string | null;
  realModel: string | null;
  eligible: boolean;
  inputPrice: number | null;
  outputPrice: number | null;
}
export const labelSchema = z
  .array(
    z.strictObject({
      id: z.enum(['1', '2', '3', '4', '5']),
      met: z.boolean(),
      note: z.string().trim().min(1),
    }),
  )
  .length(5)
  .refine((a) => new Set(a.map((m) => m.id)).size === 5);
export type CalibrationReply = (typeof replies)[number] & {
  labels: z.infer<typeof labelSchema> | null;
};
export type JudgeAnswer = Judge & {
  assigned: boolean;
  calibrations: {
    id: string;
    state: string;
    realModel: string | null;
    createdAt: string;
    completed: number;
    figures: JudgeAgreementResult | null;
    error: string | null;
    costUsd: number | null;
  }[];
};
export type Estimate = {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | null;
  modelEntryId: string | null;
};
export type RubricTry = Marking & { warnings: string[] };
export const trySchema = z.union([
  z.strictObject({ taskId: z.guid(), reply: z.string(), step: z.int().positive().optional() }),
  z.strictObject({ versionId: z.guid(), reply: z.string(), step: z.int().positive().optional() }),
]);
export type CalibrationMark = { number: number; rubric: RubricResult };

const reason = z.string().trim().min(1);
export const changesSchema = z.array(z.strictObject({ taskId: z.guid(), versionId: z.guid() }));
export const excludedSchema = z.array(z.strictObject({ taskId: z.guid(), reason }));
export const rescoreSchema = z.strictObject({
  reason,
  changes: changesSchema.default([]),
  excluded: excludedSchema.default([]),
  judgeModelEntryId: z.guid().nullable().default(null),
});
export type Rescore = z.infer<typeof rescoreSchema>;
export type ScoreVersionAnswer = Rescore & {
  id: string;
  number: number;
  official: boolean;
  state: string;
  realModel: string | null;
  error: string | null;
  limitations: string[];
  results: Pick<
    import('../experiments/results.schema.js').ResultsWorkedOut,
    'awaitingDiagnosis' | 'countedAsFailures' | 'leftOut'
  > | null;
  scores: {
    review: import('../reviews/label.schema.js').ReviewLabel;
    trialId: string;
    taskVersionId: string;
    ending: string;
    reason: string | null;
    judgeModelEntryId: string | null;
    realModel: string | null;
    score: number | null;
  }[];
};

import { isJudgeTurn, isRubricResult, type JudgeTurn } from '@goblet/contracts';
import { typedText } from '../typed-text.js';
import { versionContent } from '../tasks/task.schema.js';
export const addReply = z.strictObject({ trialId: z.guid(), knownBad: z.boolean() });
export const humanMarks = z
  .array(z.strictObject({ id: typedText.min(1), met: z.boolean(), note: typedText.min(1) }))
  .min(1)
  .refine((m) => new Set(m.map((v) => v.id)).size === m.length);
export const replyCandidate = z.object({
  trialId: z.guid(),
  scope: z.enum(['step', 'task']),
  trajectory: z.array(z.custom<JudgeTurn>(isJudgeTurn)).min(1),
  sessions: versionContent.shape.sessions,
  criteria: versionContent.shape.criteria,
  reply: z.string(),
  files: z.array(z.object({ path: z.string(), content: z.string() })),
  hidden: z.literal(true),
});
export const addedReplySchema = replyCandidate.omit({ hidden: true }).extend({
  id: z.guid(),
  number: z.number(),
  knownBad: z.boolean(),
  marks: z.array(humanMarks.element),
  state: z.enum(['marking', 'labelled']),
  hidden: z.boolean(),
  judge: z.custom<RubricResult>(isRubricResult).optional(),
  configVersionId: z.guid().optional(),
});
export type AddedReplyAnswer = z.infer<typeof addedReplySchema>;
export type ReplyCandidate = z.infer<typeof replyCandidate>;
export const replyEvidence = replyCandidate
  .pick({ scope: true, trajectory: true, reply: true, files: true })
  .extend({
    content: versionContent,
    configVersionId: z.guid(),
    judge: z.custom<RubricResult>(isRubricResult),
  });
export const startCalibrationSchema = z.strictObject({ projectId: z.guid() });
export type StartCalibration = z.infer<typeof startCalibrationSchema>;
