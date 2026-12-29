import { z } from 'zod';
import { configChangeSchema, configSummarySchema } from '../configs/config.schema.js';
import { categorySchema, labelSchema } from '../trials/failures.schema.js';
import { trialResultSchema, trialStateSchema } from '../trials/trial.schema.js';
import { typedText } from '../typed-text.js';
import { averagesSchema, estimateSchema } from './estimate.js';
import { executionSchema, planSchema, spendingCapSchema } from './plan.js';
import { planReviewSchema, readinessSchema } from './review-plan.js';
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

export const LONGEST_NAME = 120;
const nameSchema = typedText.pipe(
  z.string().min(1, 'Give the experiment a name').max(LONGEST_NAME),
);

/** What `POST /api/projects/:projectId/experiments` takes. */
export const newExperimentSchema = z.strictObject({
  name: nameSchema,
  savedSetupId: z.guid().optional(),
});
export type NewExperiment = z.infer<typeof newExperimentSchema>;

/** What making an experiment, from nothing or as a copy, answers. */
export const notMatchedSchema = z.array(
  z.object({ part: z.string(), name: z.string(), reason: z.string() }),
);
export const madeExperimentSchema = z.object({
  id: z.string(),
  notMatched: notMatchedSchema.optional(),
});
export type MadeExperiment = z.infer<typeof madeExperimentSchema>;

const experimentSummarySchema = z.object({
  demo: z.boolean().optional(),
  demoSource: z.string().optional(),
  id: z.string(),
  name: z.string(),
  state: experimentStateSchema,
  /** What its presets vary, in words. Null without a preset. */
  variable: z.string().nullable(),
  owner: z.object({ id: z.string(), name: z.string() }),
  createdBy: z.object({ id: z.string(), name: z.string() }),
});
export type ExperimentSummary = z.infer<typeof experimentSummarySchema>;

export const experimentFiltersSchema = z.strictObject({
  search: typedText.optional(),
  status: experimentStateSchema.optional(),
  ownerId: z.guid().toLowerCase().optional(),
  'awaiting-diagnosis': z.enum(['counted-as-failures', 'left-out']).optional(),
  awaitingDiagnosis: z.enum(['countedAsFailures', 'leftOut']).optional(),
});
export type ExperimentFilters = z.infer<typeof experimentFiltersSchema>;

/** All matches, newest first. Its length is the match count, including zero. */
export const experimentListSchema = z.array(
  experimentSummarySchema.extend({
    scoreVersion: z.number().optional(),
    endedAt: z.iso.datetime().nullable(),
    costUsd: z.number().nullable(),
    mainTasks: z.number(),
    awaitingDiagnosis: z.number(),
    leftOut: z.boolean(),
    verdicts: z.array(
      z.object({
        referenceId: z.string(),
        configVersionId: z.string(),
        label: z.string(),
        verdict: z.enum(['better', 'worse', 'same', 'inconclusive', 'no_verdict']),
        points: z.number().nullish(),
        mainTasks: z.number().nullable(),
      }),
    ),
    /** Each value of a draft that is over an experiment limit. Empty once the run has started. */
    overLimits: z.array(z.string()),
  }),
);
export type ExperimentList = z.infer<typeof experimentListSchema>;

/** What `PUT /api/projects/:projectId/experiments/:experimentId` takes: the whole draft. */
export const draftSchema = z.strictObject({
  name: nameSchema,
  plan: planSchema.omit({ sourceProfiles: true }),
  /** To configs the plan names. Each becomes a version, which the saved plan names instead. */
  configChanges: z.array(configChangeSchema).default([]),
});
export type Draft = z.infer<typeof draftSchema>;

/** What the admin's limits do not allow of one version, each with the reason. */
const misfitsSchema = z.array(z.string());

/**
 * What `GET /api/projects/:projectId/experiments/:experimentId/copy-preview` answers: what a copy
 * would hold, and what has changed around it since.
 */
export const copyPreviewSchema = z.object({
  /** Of the experiment to copy. */
  name: z.string(),
  /** The new draft before taking any newer task versions. */
  plan: planSchema,
  /** What the presets of the plan vary, in words. Null without a preset. */
  variable: z.string().nullable(),
  /** The baseline first, which has no label. */
  configs: z.array(
    configSummarySchema.extend({ label: z.string().nullable(), misfits: misfitsSchema }),
  ),
  tasks: z.array(
    z.object({
      versionId: z.string(),
      name: z.string(),
      number: z.number(),
      main: z.boolean(),
      misfits: misfitsSchema,
      /** Null when the plan names the newest version. */
      newest: z
        .object({ versionId: z.string(), number: z.number(), misfits: misfitsSchema })
        .nullable(),
    }),
  ),
  trialsPerTask: planSchema.shape.trialsPerTask,
  /** The others that differ from their defaults, in words. */
  settings: z.array(z.object({ name: z.string(), value: z.string() })),
});
export type CopyPreview = z.infer<typeof copyPreviewSchema>;

/** What `POST /api/projects/:projectId/experiments/:experimentId/copies` takes. */
export const copySchema = z
  .strictObject({
    /** The copy has these in place of the versions of the same tasks that the plan names. */
    newerTaskVersionIds: z.array(z.guid().toLowerCase()).default([]),
  })
  .prefault({});
export type Copy = z.infer<typeof copySchema>;

/** What starting an experiment fixes. */
const lockSchema = z.object({
  /** When the run started. The plan does not change after it. */
  at: z.string(),
  plannedComparisons: z.number(),
  /** In the same order as the groups of each config in the results. */
  groups: z.array(
    z.object({
      grouping: z.string(),
      group: z.string(),
      tasks: z.number(),
      mainTasks: z.number(),
    }),
  ),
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
  archivedAt: z.iso.datetime().optional(),
  follows: z.object({ id: z.string(), name: z.string() }).nullable(),
  earlierExperiments: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      verdicts: experimentListSchema.element.shape.verdicts,
    }),
  ),
  taskSetChoices: z
    .array(z.object({ id: z.string(), name: z.string(), number: z.number() }))
    .default([]),
  taskSetVersion: z
    .object({
      id: z.string(),
      name: z.string(),
      number: z.number(),
      incompleteReviewIds: z.array(z.string()),
    })
    .nullable(),
  plan: planSchema,
  review: planReviewSchema,
  /**
   * The readiness items of a saved draft that only the API can work out. `review` has them too.
   * Absent in a page recorded before they were kept.
   */
  savedChecks: z.array(readinessSchema).default([]),
  defaultJudgeId: z.string().nullable().optional(),
  /** What a reset of the execution settings gives on this platform. */
  executionDefaults: executionSchema,
  projectDefaults: planSchema
    .pick({ execution: true, analysis: true, trialsPerTask: true })
    .strip()
    .nullable()
    .optional(),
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
      detail: z.string().optional(),
    })
    .nullable(),
  /** The experiment whose plan it started from, or null. */
  repeatedFrom: z.object({ id: z.string(), name: z.string() }).nullable(),
  repeatChanges: z.array(z.string()),
  repeatTokenLimit: z.number().nullable(),
  repeats: z.array(
    z.object({ id: z.string(), name: z.string(), repeatChanges: z.array(z.string()) }),
  ),
  copiedFrom: z.object({ id: z.string(), name: z.string() }).nullable(),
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
  demo: z.boolean().optional(),
  demoSource: z.string().optional(),
  scoreVersion: z.number().optional(),
  taskName: z.string().optional(),
  configName: z.string().optional(),
  suggestion: labelSchema.nullable().optional(),
  agentId: z.string().optional(),
  taskId: z.string().optional(),
  main: z.boolean().optional(),
  result: trialResultSchema.nullable().optional(),
  countsAs: z.enum(['passed', 'failed', 'not-scored']).nullable().optional(),
  category: categorySchema.nullable().optional(),
  id: z.string(),
  /** Its place in the run order, from 1. */
  place: z.number(),
  /** A round holds one trial of every config, for the same task and trial number. */
  round: z.number(),
  runNumber: z.number(),
  configVersionId: z.string(),
  profileVersionId: z.string().nullable(),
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

export const repeatPreviewSchema = z.object({
  name: z.string(),
  plan: planSchema,
  estimate: estimateSchema,
  checks: z.array(
    z.object({
      part: z.enum([
        'Judge',
        'Harness build',
        'Model entry',
        'Task version',
        'Settings',
        'Outside addresses',
      ]),
      name: z.string(),
      matched: z.boolean(),
    }),
  ),
  changes: z.array(z.string()),
  warnings: z.array(z.string()).default([]),
  blockers: z.array(z.string()),
  tokenLimit: z.number().nullable(),
});
export type RepeatPreview = z.infer<typeof repeatPreviewSchema>;

/** Send back the exact changes shown by the preview. */
export const repeatSchema = z
  .strictObject({ acceptedChanges: z.array(z.string()).default([]) })
  .prefault({});
export type Repeat = z.infer<typeof repeatSchema>;
