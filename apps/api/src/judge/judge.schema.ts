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
  z.strictObject({ taskId: z.guid(), reply: z.string() }),
  z.strictObject({ versionId: z.guid(), reply: z.string() }),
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
export const startCalibrationSchema = z.strictObject({ projectId: z.guid() });
export type StartCalibration = z.infer<typeof startCalibrationSchema>;
