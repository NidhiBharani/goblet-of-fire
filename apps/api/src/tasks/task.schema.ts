import { isStartingFile, type Check, type StartingFile } from '@goblet/contracts';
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

const taskTagsSchema = z.object({
  /** Its kind of work, such as File analysis. */
  focus: z.string(),
  measures: measureSchema,
});
export type TaskTags = z.infer<typeof taskTagsSchema>;

const taskSummarySchema = z.object({
  versionId: z.string(),
  name: z.string(),
  number: z.number(),
  agent: z.object({ id: z.string(), name: z.string() }),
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
const taskVersionSummarySchema = taskSummarySchema.omit({ checkTypes: true }).extend({
  /** What the versions of one task share. */
  taskId: z.string(),
});
export type TaskVersionSummary = z.infer<typeof taskVersionSummarySchema>;

/** What `GET /api/projects/:projectId/task-versions` answers: every version, newest first. */
export const taskVersionListSchema = z.array(taskVersionSummarySchema);

/** What `GET /api/projects/:projectId/task-versions/:versionId` answers. */
export const taskVersionSchema = taskSummarySchema.omit({ checkTypes: true }).extend({
  /** Why the version was made. */
  note: z.string(),
  contentHash: z.string(),
  question: z.string(),
  laterSessions: z.array(z.string()),
  startingFiles: z.array(z.custom<StartingFile>(isStartingFile)),
  checks: z.array(
    z.object({
      name: z.string(),
      type: checkTypeSchema,
      /** The file it looks at, or null when it looks at the final answer. */
      path: z.string().nullable(),
      /** The text or pattern it expects, or null when the file only has to be there. */
      expected: z.string().nullable(),
    }),
  ),
});
export type TaskVersionAnswer = z.infer<typeof taskVersionSchema>;
export type CheckAnswer = TaskVersionAnswer['checks'][number];
