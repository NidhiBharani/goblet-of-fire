import { z } from 'zod';
import type { JudgeAgreementResult, RubricResult } from '@goblet/contracts';
import type { Judge, judgingCost } from './judge-choice.js';
import type { Marking } from './mark.js';
import type { replies } from './replies.js';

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
export type Estimate = ReturnType<typeof judgingCost>;
export type RubricTry = Marking;
export const trySchema = z.union([
  z.strictObject({ taskId: z.guid(), reply: z.string() }),
  z.strictObject({ versionId: z.guid(), reply: z.string() }),
]);
export type CalibrationMark = { number: number; rubric: RubricResult };
