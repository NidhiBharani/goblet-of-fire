import { configPairSchema, type ConfigPair } from '../configs/config.schema.js';
import { isRubricResult, type RubricResult } from '@goblet/contracts';
import { z } from 'zod';
import { consistencySchema } from './label.schema.js';
import { text } from './review.schema.js';
const scope = z.object({ step: z.int().positive().optional() });
export const replyQuery = z.object({ step: z.coerce.number().int().positive().optional() });
export const uploads = scope.extend({
  replies: z
    .array(
      z.union([
        z.strictObject({ reply: text, good: z.boolean() }),
        z.strictObject({ trialId: z.guid(), good: z.boolean() }),
      ]),
    )
    .min(1),
});
export const selection = scope.extend({
  replyIds: z.array(z.guid()).optional(),
});
export const pilot = configPairSchema.extend({
  count: z.int().positive().max(20).default(1),
});
export const confirm = z.object({ estimateId: text });
export const marks = z.array(
  z.object({
    replyId: z.guid(),
    judgeCalibrated: z.boolean(),
    rubric: z.custom<RubricResult>(isRubricResult),
  }),
);
export type ReplyCollection = {
  replies: { id: string; trialId: string | null; reply: string; good: boolean }[];
  pilots: { id: string; versionId: string; state: string; reply: string | null }[];
};
export type RubricEstimate = import('../judge/judge.schema.js').Estimate & {
  estimateId: string;
  judgeCalibrated: boolean;
};
export type PilotEstimate = ConfigPair & {
  costUsd: number | null;
  count: number;
  estimateId: string;
};
export type PilotStarted = { id: string; pilot: boolean }[];
export type RubricTestAnswer = {
  step: number | null;
  id: string;
  versionId: string;
  modelEntryId: string;
  replyIds: string[];
  state: string;
  results: z.infer<typeof marks>;
  consistency: z.infer<typeof consistencySchema> | null;
  costUsd: number | null;
  createdAt: string;
  judgeCalibrated: boolean;
  warnings: string[];
};
