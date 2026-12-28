import { z } from 'zod';
import { networkPolicySchema } from '../tasks/task.schema.js';

/** The most any experiment may use. */
export const experimentLimitsSchema = z.strictObject({
  minutesPerTrial: z.number(),
  tokensPerTrial: z.number(),
  concurrentTrials: z.number(),
  /** The largest container: this, the memory and the disk. */
  processors: z.number(),
  memoryGb: z.number(),
  diskGb: z.number(),
  /** The domains an experiment may open. */
  addresses: z.array(z.string()),
});
export type ExperimentLimits = z.infer<typeof experimentLimitsSchema>;
export type LimitName = keyof ExperimentLimits;

/** Every limit that is a number. */
export const numberLimits = [
  'minutesPerTrial',
  'tokensPerTrial',
  'concurrentTrials',
  'processors',
  'memoryGb',
  'diskGb',
] as const satisfies LimitName[];

/** What each limit is called, on the page and in a refusal. */
export const limitNames: Record<LimitName, string> = {
  minutesPerTrial: 'Minutes per trial',
  tokensPerTrial: 'Tokens per trial',
  concurrentTrials: 'Concurrent trials',
  processors: 'Processors',
  memoryGb: 'Memory in GB',
  diskGb: 'Disk in GB',
  addresses: 'Outside addresses',
};

/** Who did it, or null for the platform itself, and when. */
const doneSchema = z.object({ by: z.string().nullable(), at: z.iso.datetime() });
export type Done = z.infer<typeof doneSchema>;

export const limitsVersionSchema = z.object({
  number: z.number(),
  saved: doneSchema,
  limits: experimentLimitsSchema,
});
export type LimitsVersion = z.infer<typeof limitsVersionSchema>;

/** What `GET` and `POST /api/experiment-limits` answer: the version in force. */
export const limitsInForceSchema = limitsVersionSchema.extend({
  /** For each limit, the save that gave it the value it has now. */
  lastSet: z.record(experimentLimitsSchema.keyof(), doneSchema),
  /** Under No internet the list of addresses must be empty. */
  workerLimit: z.number().optional(),
  widestNetworkPolicy: networkPolicySchema,
});
export type LimitsInForce = z.infer<typeof limitsInForceSchema>;
