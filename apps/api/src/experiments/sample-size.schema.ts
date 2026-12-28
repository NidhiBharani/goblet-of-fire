import {
  isSampleSizeRequest,
  isSampleSizeResult,
  type SampleSizeRequest,
  type SampleSizeResult,
} from '@goblet/contracts';
import { z } from 'zod';

/** A number in an address. Empty text is no number, although JavaScript reads it as zero. */
const numberIn = <T extends z.ZodType<unknown, number>>(range: T, message: string) =>
  z.string(message).trim().min(1, message).transform(Number).pipe(z.number(message)).pipe(range);

const passRate = (name: string) => {
  const message = `Enter ${name} from 0 to 100%`;
  return numberIn(z.number().min(0, message).max(1, message), message);
};
const count = (least: number, most: number, message: string) =>
  numberIn(z.int(message).min(least, message).max(most, message), message);

/**
 * What `GET /api/projects/:projectId/sample-size` takes in its address: the pass rates to tell apart
 * as fractions, and the size of a plan, which need not be saved.
 */
export const plannedSizeSchema = z.strictObject({
  baselinePassRate: passRate('a baseline pass rate'),
  expectedPassRate: passRate('an expected pass rate'),
  /** Per main task, for each config. */
  trials: count(1, 1_000, 'Enter a whole number of trials from 1 to 1,000'),
  mainTasks: count(0, 2_000, 'Sample sizes are worked out for up to 2,000 main tasks'),
  /** Distinct runs besides the baseline. Each also gets a baseline comparison. */
  comparedConfigs: count(0, 100, 'Sample sizes are worked out for up to 100 comparisons'),
  /** All planned pairs and group verdicts. Omit for a baseline-only design. */
  plannedComparisons: count(
    0,
    100,
    'Sample sizes are worked out for up to 100 comparisons',
  ).optional(),
});
export type PlannedSize = z.infer<typeof plannedSizeSchema>;

/** What that route answers: all that the grading service was asked, and its answer as it gave it. */
export const sampleSizeSchema = z.strictObject({
  request: z.custom<SampleSizeRequest>(isSampleSizeRequest, 'This is no sample size request'),
  result: z.custom<SampleSizeResult>(isSampleSizeResult, 'This is no sample size answer'),
});
export type SampleSize = z.infer<typeof sampleSizeSchema>;
