import { isJudgeAgreementResult, type JudgeAgreementResult } from '@goblet/contracts';
import { z } from 'zod';
import { labelSchema } from '@goblet/api/judge';
import { useAnswer } from '../api/use-answer';
import { showCost } from '../trials/trace-figures';
import { counted } from '../ui/words';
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
export function useJudges(enabled: () => boolean = () => true) {
  return useAnswer(
    () => (enabled() ? '/judges' : undefined),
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
/** What judging takes, as in "30 calls, 30,000 input and 15,000 output tokens, cost unknown". */
export function cost(e: Omit<z.infer<typeof estimateSchema>, 'modelEntryId'>) {
  const [input, output] = [e.inputTokens, e.outputTokens].map((n) => n.toLocaleString('en'));
  return [
    counted(e.calls, 'call'),
    `${input ?? ''} input and ${output ?? ''} output tokens`,
    e.costUsd === null ? 'cost unknown' : showCost(e.costUsd),
  ].join(', ');
}

/** A person's mark of one criterion, while it can still be without a decision. */
export interface Mark {
  id: string;
  met: boolean | null;
  note: string;
}
/** One mark for each criterion: what was saved for it, or an empty one. */
export function marksFor(
  criteria: { id: string }[] | undefined,
  saved: Mark[] | null | undefined,
): Mark[] {
  return (criteria ?? []).map(({ id }) => {
    const mark = saved?.find((m) => m.id === id);
    return { id, met: mark?.met ?? null, note: mark?.note ?? '' };
  });
}

const replies = z.array(
  z.object({
    number: z.number(),
    question: z.string(),
    reply: z.string(),
    knownBad: z.boolean(),
    criteria: z.array(z.object({ id: z.string(), text: z.string(), required: z.boolean() })),
    labels: labelSchema.nullable(),
  }),
);
/** The replies people label, for whoever may calibrate a judge. */
export function useCalibrationReplies() {
  return useAnswer(() => '/calibration-replies', replies);
}
