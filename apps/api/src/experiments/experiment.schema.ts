import { z } from 'zod';
import { configChangeSchema } from '../configs/config.schema.js';
import { trialStateSchema } from '../trials/trial.schema.js';
import { typedText } from '../typed-text.js';
import { averagesSchema, estimateSchema } from './estimate.js';
import { executionSchema, planSchema, spendingCapSchema } from './plan.js';
import { planReviewSchema } from './review-plan.js';
import { pauseReasonSchema } from './run-event.schema.js';

export const experimentStateSchema = z.enum([
  'draft',
  'running',
  'paused',
  'completed',
  'cancelled',
]);
export type ExperimentState = z.infer<typeof experimentStateSchema>;

export const experimentStateNames: Record<ExperimentState, string> = {
  draft: 'Draft',
  running: 'Running',
  paused: 'Paused',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

/** The largest whole number the database holds. */
export const LARGEST_SEED = 2 ** 31 - 1;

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

/** What starting an experiment fixes. */
const lockSchema = z.object({
  /** When the run started. The plan does not change after it. */
  at: z.string(),
  plannedComparisons: z.number(),
  /** The run order comes from it and the plan. */
  seed: z.number(),
  /** One for each config of the plan, the baseline first. */
  runs: z.array(
    z.object({
      /** Counts the runs of the project. */
      number: z.number(),
      configVersionId: z.string(),
    }),
  ),
  /** How many trials are where. Each is counted once. */
  trials: z.object({
    /** With a result that is scored. */
    finished: z.number(),
    running: z.number(),
    waiting: z.number(),
    notScored: z.number(),
    /** Without a result, and never to get one: the experiment was cancelled first. */
    cancelled: z.number(),
  }),
});

/** What the routes of one experiment answer. No part of it says how many trials passed. */
export const experimentSchema = experimentSummarySchema.extend({
  plan: planSchema,
  review: planReviewSchema,
  /** In a draft, the inputs for estimatePlan, by config version id. */
  trialAverages: z.record(z.string(), averagesSchema).nullable(),
  /** As calculated at lock, or the current estimate for a draft. */
  estimate: estimateSchema.nullable(),
  /** Since the lock, across all attempts, including those of trials still running. */
  budget: z
    .object({
      cap: spendingCapSchema.nullable(),
      tokens: z.number().nullable(),
      costUsd: z.number().nullable(),
      /** One at the cap, possibly more as trials already going finish. */
      shareUsed: z.number().nullable(),
    })
    .nullable(),
  /** Null in a draft. */
  lock: lockSchema.nullable(),
  /** The most of its trials that run at once. Null in a draft. */
  concurrentTrials: z.number().nullable(),
  /** Null unless the experiment is paused now. */
  pause: z
    .object({
      at: z.string(),
      /** The name of the person who paused it, or null when the platform did. */
      by: z.string().nullable(),
      reason: pauseReasonSchema,
    })
    .nullable(),
});
export type ExperimentAnswer = z.infer<typeof experimentSchema>;

/** What `POST /api/projects/:projectId/experiments/:experimentId/start` takes. */
export const startSchema = z
  .strictObject({
    /** To get the run order of an earlier experiment again. Left out, the platform draws one. */
    seed: z.int().min(0).max(LARGEST_SEED).optional(),
  })
  .prefault({});
export type Start = z.infer<typeof startSchema>;

/** What `PUT /api/projects/:projectId/experiments/:experimentId/concurrent-trials` takes. */
export const concurrentTrialsSchema = z.strictObject({
  concurrentTrials: executionSchema.shape.concurrentTrials.unwrap(),
});
export type ConcurrentTrials = z.infer<typeof concurrentTrialsSchema>;

const experimentTrialSchema = z.object({
  id: z.string(),
  /** Its place in the run order, from 1. */
  place: z.number(),
  /** A round holds one trial of every config, for the same task and trial number. */
  round: z.number(),
  runNumber: z.number(),
  configVersionId: z.string(),
  taskVersionId: z.string(),
  /** Counts the trials of its run on its task version, from 1. */
  index: z.number(),
  state: trialStateSchema,
  /** When its first attempt started, or null while it waits. */
  startedAt: z.string().nullable(),
});
export type ExperimentTrial = z.infer<typeof experimentTrialSchema>;

/** What `GET /api/projects/:projectId/experiments/:experimentId/trials` answers, in the run order. */
export const experimentTrialsSchema = z.array(experimentTrialSchema);
