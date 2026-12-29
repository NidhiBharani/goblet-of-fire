import { isRubricResult, isSubmittedMark, type RubricResult } from '@goblet/contracts';
import { z } from 'zod';

export const validationInput = z.strictObject({
  assessments: z.array(
    z.strictObject({
      id: z.string().min(1),
      marks: z.array(
        z
          .strictObject({
            id: z.string().min(1),
            met: z.boolean(),
            reason: z.string().min(1),
            quote: z.string().min(1),
          })
          .refine(isSubmittedMark),
      ),
    }),
  ),
});

export const verifiedValidation = z.object({
  submittedById: z.guid(),
  submittedAt: z.iso.datetime(),
  rubrics: z.record(z.string(), z.custom<RubricResult>(isRubricResult)),
});

export function validationId(
  step: number | undefined,
  kind: 'reference' | 'empty' | 'good' | 'bad',
  index?: number,
) {
  return String(step ?? 'task') + ':' + kind + (index === undefined ? '' : ':' + String(index + 1));
}
