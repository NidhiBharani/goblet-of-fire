import { trialSchema, changedFilesSchema } from '../trials/trial.schema.js';
import { z } from 'zod';
export { changedFilesSchema, type ChangedFiles } from '../trials/trial.schema.js';

export const lowSignalTasksSchema = z.array(
  z.object({
    taskId: z.guid(),
    taskVersionId: z.guid(),
    name: z.string(),
    always: z.enum(['passed', 'failed']),
    scoredTrials: z.number(),
    experimentId: z.guid(),
  }),
);
export type LowSignalTasks = z.infer<typeof lowSignalTasksSchema>;
export const trialPairQuery = z.strictObject({
  referenceId: z.guid().toLowerCase().optional(),
  configVersionId: z.guid().toLowerCase(),
});
export const trialPairSchema = z.object({ left: z.guid(), right: z.guid() });
export type TrialPair = z.infer<typeof trialPairSchema>;

const position = z.object({ session: z.number(), step: z.number() });
const trace = trialSchema.shape.attempts.element.shape.trace;
export const trialComparisonSchema = z.object({
  left: trialSchema,
  right: trialSchema,
  steps: z.array(position.extend({ left: trace, right: trace, same: z.boolean() })),
  firstDifference: position.nullable(),
  files: z.object({ left: changedFilesSchema, right: changedFilesSchema }),
});
export type TrialComparison = z.infer<typeof trialComparisonSchema>;
