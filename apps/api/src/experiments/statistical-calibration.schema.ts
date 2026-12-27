import {
  isStatisticalCalibrationRequest,
  isStatisticalCalibrationResult,
  type StatisticalCalibrationRequest,
  type StatisticalCalibrationResult,
} from '@goblet/contracts';
import { z } from 'zod';

/** What `GET /api/projects/:projectId/experiments/:experimentId/statistical-calibration` answers. */
export const statisticalCalibrationSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('waiting') }),
  /** The grading service gave no answer the last time, and is asked again. */
  z.object({ state: z.literal('not_reachable') }),
  /** The grading service takes no design of this size. */
  z.object({ state: z.literal('too_large') }),
  z.object({
    state: z.literal('worked_out'),
    at: z.string(),
    /** The design and the true effects that were tried. */
    request: z.custom<StatisticalCalibrationRequest>(isStatisticalCalibrationRequest),
    /** The grading service's answer as it gave it. */
    result: z.custom<StatisticalCalibrationResult>(isStatisticalCalibrationResult),
  }),
]);
export type StatisticalCalibrationAnswer = z.infer<typeof statisticalCalibrationSchema>;

/** Reads a row of the database. Zod drops what the state has no use for. */
export function readStoredCalibration({
  workedOutAt,
  ...stored
}: {
  state: string;
  request: unknown;
  result: unknown;
  workedOutAt: Date | null;
}): StatisticalCalibrationAnswer {
  return statisticalCalibrationSchema.parse({ ...stored, at: workedOutAt?.toISOString() });
}
