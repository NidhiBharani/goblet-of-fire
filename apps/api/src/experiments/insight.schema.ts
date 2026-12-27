import { z } from 'zod';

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
export const trialPairQuery = z.strictObject({ configVersionId: z.guid().toLowerCase() });
export const trialPairSchema = z.object({ left: z.guid(), right: z.guid() });
export type TrialPair = z.infer<typeof trialPairSchema>;
