import { z } from 'zod';
export const reviewModeSchema = z.enum(['ai_and_human', 'ai_only', 'human_only', 'none']);
export const policySchema = z.strictObject({
  startingMode: reviewModeSchema,
  incompleteReview: z.enum(['block', 'warn', 'record']),
});
export type ReviewPolicy = z.infer<typeof policySchema>;
export const consistencySchema = z.object({
  consistent: z.int(),
  total: z.int(),
  inconsistent: z.array(z.string()),
  label: z.string(),
});
/** The label of a version whose AI review gave no answer, so that its author sees it wait. */
export const aiFailed = 'AI review failed';
export const labelSchema = z.object({
  state: z.string(),
  mode: reviewModeSchema,
  label: z.string(),
  dismissed: z.array(z.object({ finding: z.string(), reason: z.string() })),
  reviewId: z.string().optional(),
});
export type ReviewLabel = z.infer<typeof labelSchema>;
export const reviewsSchema = z.array(z.object({ taskVersionId: z.string(), review: labelSchema }));
