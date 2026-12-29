import {
  isCheck,
  isScoring,
  isGradeResult,
  type GradeResult,
  type Scoring,
  isStartingFile,
  type Check,
  type StartingFile,
} from '@goblet/contracts';
import { z } from 'zod';

/** What a trial's container may reach (ADR-0007), narrowest first. */
export const networkPolicies = ['no_internet', 'limited', 'internet'] as const;
export const networkPolicySchema = z.enum(networkPolicies);
export type NetworkPolicy = z.infer<typeof networkPolicySchema>;

export const networkPolicyNames: Record<NetworkPolicy, string> = {
  no_internet: 'No internet',
  limited: 'Limited',
  internet: 'Internet',
};

export const checkTypeSchema = z.enum([
  'file_absent',
  'file_json_equals',
  'unit_tests',
  'only_changed',
  'file_exists',
  'file_content_equals',
  'file_content_contains',
  'final_answer_equals',
  'final_answer_contains',
  'final_answer_matches',
] satisfies Check['type'][]);
export type CheckType = Check['type'];

/** What a task is there to show. */
export const measureSchema = z.enum(['memory', 'skill', 'control']);
export type Measure = z.infer<typeof measureSchema>;

export const measureNames: Record<Measure, string> = {
  memory: 'Memory',
  skill: 'Skill',
  control: 'Control',
};

export const taskTagsSchema = z.object({
  /** Its kind of work, such as File analysis. */
  focus: z.string(),
  measures: measureSchema,
});
export type TaskTags = z.infer<typeof taskTagsSchema>;

import { reviewModeSchema, labelSchema, consistencySchema } from '../reviews/label.schema.js';
export { reviewModeSchema };
export const keySchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/);
const nonempty = z.string().trim().min(1);
export const createTaskSchema = z.strictObject({
  key: keySchema,
  name: nonempty,
  taskSetId: z.guid(),
  tags: taskTagsSchema,
  reviewMode: reviewModeSchema.optional(),
});
export const editTaskSchema = createTaskSchema.omit({ key: true, taskSetId: true }).partial();
export const noteSchema = nonempty.regex(/^[^\r\n]+$/);
export const saveSchema = z.strictObject({
  note: noteSchema,
  basedOnVersionId: z.guid().nullable(),
});
export const draftSchema = z.record(z.string(), z.json());
const file = z.custom<StartingFile>(isStartingFile);
const limit = z.int().positive().nullable().default(null);
export const limitsSchema = z.object({
  steps: limit,
  minutes: limit,
  memoryGb: z.number().positive().nullable().default(null),
});
const criterion = z.object({
  id: nonempty,
  text: nonempty,
  weight: z.number().positive().default(1),
  required: z.boolean().default(false),
  passExample: z.string().default(''),
  failExample: z.string().default(''),
});
const answer = z.object({
  finalAnswer: z.string().nullable().default(null),
  files: z.array(file).default([]),
  removedFiles: z.array(z.string()).default([]),
  goodReplies: z.array(z.string()).default([]),
  badReplies: z.array(z.string()).default([]),
});
const assessment = z.strictObject({
  reasoning: z.string().default(''),
  answer: answer.prefault({}),
  criteria: z.array(criterion).default([]),
  passMark: z.number().positive().max(100).default(80),
  scoring: z
    .custom<Scoring>(isScoring, 'Invalid scoring rule or pass mark')
    .default({ rule: 'all_must_pass' }),
  checks: z.array(z.custom<Check>(isCheck, 'Invalid check')).default([]),
});

export const taskStepSchema = assessment.extend({
  prompt: z.string().refine((t) => !!t.trim(), 'Give a prompt.'),
  session: z.int().positive().default(1),
  resetWorkspace: z.boolean().default(false),
  files: z.array(file).default([]),
  limits: z.strictObject({ steps: limit, tokens: limit, minutes: limit }).prefault({}),
  weight: z.number().positive().default(1),
  required: z.boolean().default(false),
  stopOnFailure: z.boolean().default(false),
});
export type TaskStep = z.infer<typeof taskStepSchema>;
export const versionContent = assessment.extend({
  steps: z.array(taskStepSchema).min(1),
  taskWeight: z.number().positive().default(1),
  overallPassMark: z.number().positive().max(100).default(100),
  /** Derived prompt list for judges. Authored instructions live on steps. */
  sessions: z.array(z.object({ prompt: z.string() })).default([]),
  startingFiles: z.array(file).default([]),
  networkPolicy: networkPolicySchema.default('no_internet'),
  allowedDomains: z.array(z.hostname()).default([]),
  limits: limitsSchema.prefault({}),
});
export type VersionContent = z.infer<typeof versionContent>;
export const validationSchema = z.object({
  versionId: z.string(),
  state: z.enum(['waiting', 'running', 'passed', 'failed']),
  checks: z.array(
    z.object({
      name: z.string(),
      step: z.int().positive().optional(),
      outcome: z.enum(['passed', 'failed', 'warning', 'not_run']),
      detail: z.string(),
      judgeCalibrated: z.boolean().optional(),
      trialIds: z.array(z.guid()).optional(),
      /** How many of its pilot trials have no result yet. */
      unfinishedTrials: z.number().optional(),
      grade: z.custom<GradeResult>(isGradeResult).nullable(),
    }),
  ),
});
export type TaskValidationAnswer = z.infer<typeof validationSchema>;
export const taskSetVersionSchema = z.object({
  id: z.string(),
  setId: z.string(),
  number: z.number(),
  note: z.string(),
  taskVersionIds: z.array(z.string()),
  incompleteReviewIds: z.array(z.string()),
});
export const taskSetSchema = z.object({
  disabled: z.boolean().optional(),
  id: z.string(),
  name: z.string(),
  taskIds: z.array(z.string()),
});
export const importPreviewSchema = z.object({
  taskSetId: z.guid(),
  token: z.string(),
  items: z.array(
    z.object({
      key: keySchema,
      name: z.string(),
      action: z.enum(['create', 'update']),
      taskId: z.guid().nullable(),
      hasDraft: z.boolean(),
      basedOnVersionId: z.guid().nullable(),
    }),
  ),
});
export const changesSchema = z.object({
  added: z.array(z.string()),
  removed: z.array(z.string()),
  changed: z.array(z.object({ from: z.string(), to: z.string() })),
  blocked: z.array(z.string()),
  reordered: z.boolean().default(false),
  incompleteReviewIds: z.array(z.string()),
  taskVersionIds: z.array(z.string()),
});
export const privateDraftSchema = z.object({
  taskId: z.string(),
  basedOnVersionId: z.string().nullable(),
  content: draftSchema,
  source: z.string(),
});
export type TaskDraftAnswer = z.infer<typeof privateDraftSchema>;
const taskSummarySchema = z.object({
  disabled: z.boolean().optional(),
  taskSetId: z.guid(),
  taskSetName: z.string().default('Project tasks'),
  ownerId: z.guid().optional(),
  archivedAt: z.iso.datetime().optional(),
  review: labelSchema,
  consistency: consistencySchema.nullable(),
  taskId: z.string(),
  key: z.string(),
  state: z.string(),
  reviewMode: reviewModeSchema,
  sessionCount: z.number(),
  graderTypes: z.array(z.string()),
  inUseVersionId: z.string().nullable(),
  hasMyDraft: z.boolean(),
  versionId: z.string(),
  name: z.string(),
  number: z.number(),
  agent: z.object({ id: z.string(), name: z.string() }).nullable(),
  tags: taskTagsSchema,
  /** One for each check, in order. */
  checkTypes: z.array(checkTypeSchema),
  networkPolicy: networkPolicySchema,
  /** The domains it needs under Limited. Empty under any other policy. */
  allowedDomains: z.array(z.string()),
});
export type TaskSummary = z.infer<typeof taskSummarySchema>;

/** What `GET /api/projects/:projectId/tasks` answers: each task at its newest version. */
export const taskListSchema = z.array(taskSummarySchema);

/** A task version as a plan can name it. */
const taskVersionSummarySchema = taskSummarySchema
  .pick({
    taskSetId: true,
    review: true,
    versionId: true,
    number: true,
    name: true,
    agent: true,
    tags: true,
    networkPolicy: true,
  })
  .extend({
    hasRubric: z.boolean().default(false),
    rubricCount: z.int().nonnegative().optional(),
    /** What the versions of one task share. */
    taskId: z.string(),
    allowedDomains: z.array(z.string()),
  });
export type TaskVersionSummary = z.infer<typeof taskVersionSummarySchema>;

/** What `GET /api/projects/:projectId/task-versions` answers: every version, newest first. */
export const taskVersionListSchema = z.array(taskVersionSummarySchema);

const visibleAssessment = {
  reasoning: z.string(),
  answer: answer.optional(),
  criteria: z.array(criterion.partial({ passExample: true, failExample: true })),
  passMark: z.number(),
  scoring: versionContent.shape.scoring,
  checks: z.array(
    z.object({
      weight: z.number(),
      required: z.boolean(),
      command: z.string().optional(),
      test_files: z.array(file).optional(),
      paths: z.array(z.string()).optional(),
      pointer: z.string().optional(),
      pattern: z.string().optional(),
      name: z.string(),
      type: checkTypeSchema,
      /** The file it looks at, or null when it looks at the final answer. */
      path: z.string().nullable(),
      /** The text or pattern it expects, or null when the file only has to be there. */
      expected: z.json(),
    }),
  ),
};
/** What `GET /api/projects/:projectId/task-versions/:versionId` answers. */
export const taskVersionSchema = taskSummarySchema.omit({ checkTypes: true }).extend({
  oracleReviewId: z.guid().optional(),
  authorId: z.string(),
  createdAt: z.string(),
  source: z.string(),
  partHashes: z.record(z.string(), z.string()),
  answersHidden: z.boolean(),
  sessions: versionContent.shape.sessions,
  limits: limitsSchema,
  ...visibleAssessment,
  steps: z.array(taskStepSchema.extend(visibleAssessment)),
  taskWeight: z.number(),
  overallPassMark: z.number(),
  /** Why the version was made. */
  note: z.string(),
  contentHash: z.string(),
  question: z.string(),
  startingFiles: z.array(z.custom<StartingFile>(isStartingFile)),
});
export type TaskVersionAnswer = z.infer<typeof taskVersionSchema>;
export type CheckAnswer = TaskVersionAnswer['checks'][number];
