import { isJudgeAgreementResult, type JudgeAgreementResult } from '@goblet/contracts';
import { z } from 'zod';
import { useAnswer } from '../api/use-answer';
const judges = z.array(
  z.object({
    modelEntryId: z.string(),
    name: z.string(),
    realModel: z.string().nullable(),
    family: z.string().nullable(),
    eligible: z.boolean(),
    assigned: z.boolean(),
    calibrations: z.array(
      z.object({
        id: z.string(),
        state: z.string(),
        realModel: z.string().nullable(),
        error: z.string().nullable(),
        completed: z.number(),
        figures: z.custom<JudgeAgreementResult>(isJudgeAgreementResult).nullable(),
        costUsd: z.number().nullable(),
      }),
    ),
  }),
);
export const pending = (state: string) => state === 'running' || state === 'waiting';
export function useJudges() {
  return useAnswer(
    () => '/judges',
    judges,
    (list) => (list?.some((j) => j.calibrations.some((c) => pending(c.state))) ? 1500 : false),
  );
}
export const estimateSchema = z.object({
  calls: z.number(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  costUsd: z.number().nullable(),
  modelEntryId: z.string().nullable(),
});
export function cost(e: z.infer<typeof estimateSchema>) {
  return (
    String(e.calls) +
    ' calls · ' +
    String(e.inputTokens) +
    ' input tokens · ' +
    String(e.outputTokens) +
    ' output tokens · ' +
    (e.costUsd === null ? 'Cost unknown' : '$' + String(e.costUsd))
  );
}
