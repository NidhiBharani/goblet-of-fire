import {
  isGradeResult,
  type GradeResult,
  isCheckResult,
  isOutputFile,
  type OutputFile,
} from '@goblet/contracts';
import { taskStepSchema, versionContent } from '../tasks/task.schema.js';
import { diagnosisSchema, labelSchema, categorySchema, leftOutSchema } from './failures.schema.js';
import { modelContentSchema } from '../models/models.schema.js';
import { z } from 'zod';
import {
  configPairSchema,
  harnessSettingsSchema,
  configSettingsSchema,
  configSummarySchema,
} from '../configs/config.schema.js';
import { checkTypeSchema, networkPolicySchema } from '../tasks/task.schema.js';

/** What `POST /api/projects/:projectId/trials` takes. */
export const newTrialSchema = configPairSchema.extend({ taskVersionId: z.guid() }).or(
  z.strictObject({
    configVersionId: z.guid(),
    taskVersionId: z.guid(),
  }),
);
export type NewTrial = z.infer<typeof newTrialSchema>;

/** What `POST /api/projects/:projectId/trials` answers, once the trial is queued. */
export const startedTrialSchema = z.object({ id: z.string() });
export type StartedTrial = z.infer<typeof startedTrialSchema>;

const attemptStates = [
  'running',
  'completed',
  'timed_out',
  'fault',
  'graded',
  'cancelled',
] as const;
export const trialStateSchema = z.enum(['planned', 'queued', ...attemptStates]);
export type TrialState = z.infer<typeof trialStateSchema>;

/** The results in docs/prd/rules.md that the platform can give so far, and the one ADR-0011 adds. */
export const trialResultSchema = z.enum([
  'failed_diagnosed',
  'not_scored_task_fault',
  'not_scored_platform_fault',
  'passed',
  'failed_wrong_result',
  'failed_out_of_budget',
  'failed_harness_crash',
  'failed_broke_container',
  'failed_model_refused',
  'failed_awaiting_diagnosis',
  'not_scored_provider_fault',
  'not_scored_container_fault',
  'not_scored_settings_mismatch',
  'not_scored_judge_fault',
]);
export type TrialResult = z.infer<typeof trialResultSchema>;

/** What one trial may use. It is saved with the trial when it is made, and never changes. */
export const trialTermsSchema = z.object({
  memoryPilot: z.literal(true).optional(),
  /** Waiting on a rate limit does not count. */
  timeLimitMinutes: z.number().positive(),
  processors: z.number().positive(),
  memoryGb: z.number().positive(),
  /** For the workspace and the harness home together. */
  diskGb: z.number().positive(),
  /** How many more attempts a result that is not scored gets. */
  platformFaultRetries: z.number().int().min(0).max(10),
  /**
   * The outside addresses of its experiment. Under Limited it reaches those domains of its task that
   * are among them. Left out for a trial in no experiment, which reaches every domain of its task.
   */
  addresses: z.array(z.string()).optional(),
  /** Copied from the locked config version. Older and standalone trials use the version directly. */
  stepBudget: configSettingsSchema.shape.stepBudget.optional(),
  tokenBudget: configSettingsSchema.shape.tokenBudget.optional(),
});
export type TrialTerms = z.infer<typeof trialTermsSchema>;

const versionSchema = z.object({ versionId: z.string(), name: z.string(), number: z.number() });

/** What an attempt asked the egress proxy for. */
export const networkUseSchema = z.object({
  /** In order. */
  requests: z.array(
    z.object({
      time: z.string(),
      /** HOST:PORT, as the trial named them. */
      address: z.string(),
      /** Whether its policy let it through. The site may still not have answered. */
      allowed: z.boolean(),
    }),
  ),
  /** How many more there were, past the most that are kept. */
  leftOut: z.number(),
});
export type NetworkUse = z.infer<typeof networkUseSchema>;

/** What model calls add up to. */
const callTotalsSchema = z.object({
  modelCalls: z.number(),
  /** This and the two below are null when a call that reached for the model did not report it. */
  inputTokens: z.number().nullable(),
  cachedInputTokens: z.number().nullable().optional(),
  outputTokens: z.number().nullable(),
  costUsd: z.number().nullable(),
});
export type CallTotals = z.infer<typeof callTotalsSchema>;

export const changedFilesSchema = z.object({
  leftOutBy: z.string().nullable(),
  files: z.array(
    z.object({
      path: z.string(),
      change: z.enum(['created', 'changed', 'deleted']),
      before: z.string().nullable(),
      after: z.string().nullable(),
      sizeBefore: z.number().nullable(),
      sizeAfter: z.number().nullable(),
      omitted: z.enum(['too_large', 'not_text']).nullable(),
    }),
  ),
});
export type ChangedFiles = z.infer<typeof changedFilesSchema>;

const stepEvidence = z.object({
  position: z.int().positive(),
  prompt: z.string().nullable(),
  status: z.enum(['completed', 'budget_reached', 'interrupted']),
  finalAnswer: z.string().nullable(),
  /** Relative to this step's workspace. Null when the retention policy excludes changes. */
  changes: changedFilesSchema.nullable(),
});

const attemptSchema = z.object({
  /** From 1. */
  number: z.number(),
  /** Null for one from before it was kept. */
  startedAt: z.string().nullable(),
  state: z.enum(attemptStates),
  /** The trial result it ended with, once it has. Only the last attempt decides the trial's. */
  ending: trialResultSchema.nullable(),
  /** Why it ended so, in plain words. */
  reason: z.string().nullable(),
  /** What it left behind, or null while it runs and when the container left nothing. */
  output: z
    .object({
      finalAnswer: z.string().nullable(),
      steps: z.array(stepEvidence).optional(),
      /** New files, and those that differ from the task's. No content: not text, or too large. */
      changedFiles: z.array(z.custom<OutputFile>(isOutputFile)),
      /** The task's files that are gone. */
      removedFiles: z.array(z.string()),
    })
    .nullable(),
  /** Null while it runs, and when its policy is No internet: it then has no egress proxy to ask. */
  networkUse: networkUseSchema.nullable(),
  /** Of this attempt's own model calls. */
  totals: callTotalsSchema,
  /** `TraceEvent`s of the contracts, in order. */
  steps: z.array(
    z.object({
      position: z.number(),
      step: z.number(),
      time: z.string(),
      inputTokens: z.number().nullable(),
      cachedInputTokens: z.number().optional(),
      outputTokens: z.number().nullable(),
    }),
  ),
  cutOffAfter: z.number().nullable(),
  trace: z.array(z.looseObject({ type: z.string(), time: z.string() })),
});

/** A `CheckResult` of the contracts, and the type of its check. */
const checkResultSchema = z
  .looseObject({ type: checkTypeSchema })
  .transform(({ type, ...result }, context) => {
    if (isCheckResult(result)) return { ...result, type };
    context.addIssue('Not a valid CheckResult.');
    return z.NEVER;
  });

const assessmentSchema = z.object({
  checks: z.array(checkResultSchema),
  criteria: z.array(
    z.object({
      id: z.string(),
      text: z.string(),
      passExample: z.string().optional(),
      failExample: z.string().optional(),
      reason: z.string().optional(),
      quote: z.string().optional(),
      met: z.boolean().optional(),
      weight: z.number(),
      required: z.boolean(),
    }),
  ),
  /** Absent for someone who may not see it, so nothing takes its place. */
  answer: versionContent.shape.answer.unwrap().optional(),
});

/** What `GET /api/projects/:projectId/trials/:trialId` answers. */
import { labelSchema as reviewLabelSchema } from '../reviews/label.schema.js';
export const trialSchema = z.object({
  demo: z.boolean().optional(),
  demoSource: z.string().optional(),
  review: reviewLabelSchema,
  pilot: z.boolean(),
  modelEntryVersionId: z.string().nullable(),
  adapterEntryId: z.string().nullable(),
  pairEntryId: z.string().nullable(),
  modelEntryVersion: modelContentSchema.nullable(),
  id: z.string(),
  /** Null for a trial that was started by itself, from a task's page. */
  run: z
    .object({
      /** Counts the runs of the project. */
      number: z.number(),
      /** The trial's place in the run order of the experiment, from 1. */
      place: z.number().nullable(),
      experiment: z.object({ id: z.string(), name: z.string() }),
    })
    .nullable(),
  /** Counts the trials of its config version on its task version, from 1, within its run if it has one. */
  index: z.number(),
  state: trialStateSchema,
  /**
   * Null until the trial is over: its last attempt has ended and, if it is to be graded, is. A
   * cancelled trial never has one.
   */
  result: trialResultSchema.nullable(),
  effectiveResult: trialResultSchema.nullable(),
  category: categorySchema.nullable(),
  suggestion: labelSchema.nullable(),
  labels: z.array(labelSchema),
  diagnoses: z.array(diagnosisSchema),
  crossCheckId: z.string().nullable(),
  crossChecks: z.array(
    z.object({ id: z.string(), hypothesis: z.string(), startedById: z.string(), at: z.string() }),
  ),
  leftOut: leftOutSchema,
  memoryUnavailable: z.string().nullable(),
  settings: configSettingsSchema,
  harnessSettings: harnessSettingsSchema.optional(),
  grading: z.object({
    ...assessmentSchema.shape,
    assessments: z
      .array(assessmentSchema.extend({ step: z.int().positive().nullable() }))
      .optional(),
    rule: versionContent.shape.scoring,
    score: z.number().nullable(),
    passMark: z.number().nullable(),
    fault: z.string().nullable(),
    /** Why the trial ended so in this scoring. Absent in a page recorded before it was kept. */
    reason: z.string().nullable().optional(),
    attempts: z.array(
      z.object({
        number: z.number(),
        ending: trialResultSchema.nullable(),
        reason: z.string().nullable(),
      }),
    ),
  }),
  /** Null for a trial made before they were kept. */
  terms: trialTermsSchema.nullable(),
  /** What its container could reach, or null until its first attempt. */
  networkPolicy: networkPolicySchema.nullable(),
  /** The domains it could reach under Limited. Empty under any other policy. */
  allowedDomains: z.array(z.string()),
  config: versionSchema.extend({
    modelConfigVersionId: z.guid().optional(),
    harnessConfigVersionId: z.guid().optional(),
    modelConfigId: z.guid().optional(),
    harnessConfigId: z.guid().optional(),
    modelConfigName: z.string().optional(),
    harnessConfigName: z.string().optional(),
    modelConfigNumber: z.number().optional(),
    harnessConfigNumber: z.number().optional(),
  }),
  profileVersionId: z.string().nullable(),
  /** Absent on older demo pages. Null means the trial ran without a profile. */
  profile: versionSchema.nullable().optional(),
  harness: configSummarySchema.shape.harness.optional(),
  task: versionSchema.extend({
    steps: z
      .array(taskStepSchema.pick({ prompt: true, session: true, resetWorkspace: true }))
      .optional(),
  }),
  /** Of the model calls of every attempt. Those of all but the last attempt are the trial's retries. */
  totals: callTotalsSchema,
  /** In order. A retry is a new attempt, never a new trial. */
  attempts: z.array(attemptSchema),
  /** In the order of the task version's checks. Empty until the trial is graded. */
  checkResults: z.array(checkResultSchema),
  scoreVersion: z.number().optional(),
  scoredTaskVersionId: z.string().optional(),
  judgeCalls: z.number().optional(),
  judgeCostUsd: z.number().nullable().optional(),
  judgeModelEntryId: z.string().optional(),
  realModel: z.string().nullable().optional(),
  grade: z.custom<GradeResult>(isGradeResult).optional(),
});
export type TrialAnswer = z.infer<typeof trialSchema>;

const failureSummary = z.object({
  trialId: z.guid(),
  taskName: z.string(),
  configName: z.string(),
  state: trialStateSchema,
  result: trialResultSchema,
  diagnosis: diagnosisSchema.nullable(),
});

export const oracleFailuresSchema = z.object({
  total: z.int().nonnegative(),
  limit: z.int().positive(),
  offset: z.int().nonnegative(),
  failures: z.array(failureSummary),
});

/** Only the evidence needed to diagnose. The full trial requires experiment.view. */
export const oracleFailureSchema = failureSummary.extend({
  diagnoses: trialSchema.shape.diagnoses,
  category: trialSchema.shape.category,
  grading: trialSchema.shape.grading.pick({
    score: true,
    passMark: true,
    reason: true,
    checks: true,
    criteria: true,
  }),
  attempts: z.array(
    attemptSchema
      .pick({ number: true, ending: true, reason: true, trace: true, cutOffAfter: true })
      .extend({
        finalAnswer: z.string().nullable(),
      }),
  ),
});

/** What `GET /api/projects/:projectId/trials/:trialId/progress` sends each time any of it changes. */
export interface Progress {
  state: TrialState;
  result: TrialResult | null;
  /** The number of the last attempt, or null before the first. */
  attempt: number | null;
  /** How many events the last attempt's trace holds. */
  traceEvents: number;
}
