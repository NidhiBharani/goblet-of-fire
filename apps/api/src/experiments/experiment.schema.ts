import { z } from 'zod';
import { configChangeSchema } from '../configs/config.schema.js';
import { typedText } from '../typed-text.js';
import { planSchema } from './plan.js';
import { planReviewSchema } from './review-plan.js';

export const experimentStateSchema = z.enum(['draft']);
export type ExperimentState = z.infer<typeof experimentStateSchema>;

export const experimentStateNames: Record<ExperimentState, string> = { draft: 'Draft' };

const nameSchema = typedText.pipe(z.string().min(1, 'Give the experiment a name').max(120));

/** What `POST /api/projects/:projectId/experiments` takes. */
export const newExperimentSchema = z.strictObject({ name: nameSchema });
export type NewExperiment = z.infer<typeof newExperimentSchema>;

/** What `POST /api/projects/:projectId/experiments` answers. */
export const madeExperimentSchema = z.object({ id: z.string() });
export type MadeExperiment = z.infer<typeof madeExperimentSchema>;

const experimentSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  state: experimentStateSchema,
  /** What its presets vary, in words. Null without a preset. */
  variable: z.string().nullable(),
  owner: z.object({ id: z.string(), name: z.string() }),
});
export type ExperimentSummary = z.infer<typeof experimentSummarySchema>;

/** What `GET /api/projects/:projectId/experiments` answers, newest first. */
export const experimentListSchema = z.array(experimentSummarySchema);

/** What `PUT /api/projects/:projectId/experiments/:experimentId` takes: the whole draft. */
export const draftSchema = z.strictObject({
  name: nameSchema,
  plan: planSchema,
  /** To configs the plan names. Each becomes a version, which the saved plan names instead. */
  configChanges: z.array(configChangeSchema).default([]),
});
export type Draft = z.infer<typeof draftSchema>;

/** What `GET` and `PUT /api/projects/:projectId/experiments/:experimentId` answer. */
export const experimentSchema = experimentSummarySchema.extend({
  plan: planSchema,
  review: planReviewSchema,
});
export type ExperimentAnswer = z.infer<typeof experimentSchema>;
