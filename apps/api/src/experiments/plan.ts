import { z } from 'zod';

/** Text a person types. JSONB takes neither a null character nor half of a surrogate pair. */
export const typedText = z
  .string()
  .refine((text) => text.isWellFormed() && !text.includes('\0'), 'Remove the unreadable character')
  .trim();

const versionId = z.guid().toLowerCase();
const trialCount = z.int('Use a whole number of trials').min(1, 'Use at least 1 trial per task');

/**
 * What an experiment is planned to compare, as one document (ADR-0013). A draft may leave parts
 * open. There is one list of tasks and one pair of trial counts, so every config gets the same.
 */
export const planSchema = z.strictObject({
  /** The config version the others are compared with. */
  baselineId: versionId.nullable(),
  compared: z.array(
    z.strictObject({
      configVersionId: versionId,
      label: typedText.pipe(z.string().min(1, 'Give every compared config a label').max(80)),
    }),
  ),
  hypothesis: typedText.pipe(z.string().max(5_000)),
  /** Whose tasks the experiment covers. */
  agentIds: z.array(versionId),
  tasks: z.array(
    z.strictObject({
      taskVersionId: versionId,
      /** Main tasks decide the verdict. The others only check that nothing else got worse. */
      main: z.boolean(),
    }),
  ),
  trialsPerTask: z.strictObject({ main: trialCount, other: trialCount }),
});
export type Plan = z.infer<typeof planSchema>;

/** The plan of a new experiment, with the trials per task of the Settings sheet. */
export const emptyPlan: Plan = {
  baselineId: null,
  compared: [],
  hypothesis: '',
  agentIds: [],
  tasks: [],
  trialsPerTask: { main: 5, other: 5 },
};
