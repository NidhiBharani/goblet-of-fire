import { z } from 'zod';
import { configVersionSchema } from '../configs/config.schema.js';
import { experimentStateSchema } from '../experiments/experiment.schema.js';
import { modelVersionSchema } from '../models/models.schema.js';
import { runQuery } from '../trail/trail.schema.js';
import { rate, runEvidence, verdict } from './dashboard.schema.js';

const id = z.guid().toLowerCase();
export const filters = runQuery.extend({
  scope: z.literal('experiment').optional(),
  experiment: id.optional(),
  config: id.optional(),
  'config-version': id.optional(),
  model: z.string().optional(),
  harness: z.string().optional(),
  scoring: z.enum(['current', 'original']).default('current'),
});
export const pair = filters
  .pick({ scoring: true, 'awaiting-diagnosis': true })
  .extend({ a: id, b: id });
export const detailQuery = pair
  .omit({ a: true, b: true })
  .extend({ scoring: z.enum(['current', 'original']).default('original') });
export type Filters = z.infer<typeof filters>;
export type Pair = z.infer<typeof pair>;

const named = z.object({ id: z.string(), name: z.string() });
const taskSet = named.extend({ number: z.number() });

/** What a run did over some tasks. */
const runMeasures = z.object({
  passRate: rate,
  costPerTrial: rate,
  medianTime: rate,
  tokensPerTrial: rate,
  /** What its model calls used. Only the priced and recorded ones are in the totals. */
  trace: z
    .object({
      calls: z.number(),
      recorded: z.number(),
      priced: z.number(),
      usd: z.number().nullable(),
      tokens: z.number(),
    })
    .optional(),
});
export type RunMeasures = z.infer<typeof runMeasures>;

const runTask = z.object({
  taskId: z.string(),
  versionId: z.string(),
  name: z.string(),
  number: z.number(),
  main: z.boolean(),
});

export const runSchema = runMeasures.extend({
  ...runEvidence.shape,
  demo: z.boolean().optional(),
  id: z.string(),
  number: z.number(),
  configVersion: configVersionSchema,
  configPlace: z.int().nonnegative().optional(),
  experiment: named,
  role: z.enum(['baseline', 'reference', 'compared']),
  state: experimentStateSchema,
  endedAt: z.string().nullable(),
  verdict: verdict.nullable(),
  byTask: z.array(runMeasures.extend({ taskId: z.string() })),
  taskVersions: z.array(runTask),
  taskSet: taskSet.nullable().optional(),
  scoreVersion: z.number(),
  oracle: z.boolean().optional(),
  judge: z
    .object({
      scoreVersionId: z.string(),
      modelEntryId: z.string(),
      realModel: z.string().nullable(),
    })
    .nullable(),
  revised: z.object({ verdict }).nullable(),
});
export type Run = z.infer<typeof runSchema>;

export const leftOutTaskSchema = z.object({
  experimentId: z.string().optional(),
  taskId: z.string(),
  name: z.string(),
  why: z.string(),
  rescore: z.boolean(),
});

/** What `GET /api/projects/:projectId/runs` answers. */
export const runHistorySchema = z.object({
  runs: z.array(runSchema),
  sharedTasks: z.array(
    z.object({
      experimentId: z.string().optional(),
      taskId: z.string(),
      name: z.string(),
      rescored: z.boolean(),
    }),
  ),
  leftOutTasks: z.array(leftOutTaskSchema),
});

/** What `GET .../runs/compare` answers, apart from what differs between the two configs. */
export const runComparisonSchema = z.object({
  a: runSchema,
  b: runSchema,
  planned: z.boolean(),
  verdict: verdict.nullable(),
  oneThingChanged: z.boolean(),
  taskChanges: z.array(
    z.object({
      taskId: z.string(),
      name: z.string(),
      before: z.number(),
      after: z.number(),
      change: z.number(),
      rescored: z.boolean(),
    }),
  ),
  leftOutTasks: z.array(leftOutTaskSchema),
});

/** What `GET .../runs/:runId` answers. */
export const runDetailSchema = runSchema.extend({
  modelEntry: modelVersionSchema.nullable(),
  harnessBuild: named.extend({ version: z.string() }),
  taskSet: taskSet.nullable(),
  leftOutTasks: z.array(leftOutTaskSchema),
  taskVersions: z.array(
    runTask.extend({
      checks: z.array(z.object({ name: z.string(), type: z.string() })),
      rubric: z.object({
        criteria: z.array(z.object({ text: z.string(), weight: z.number() })),
        passMark: z.number(),
      }),
    }),
  ),
});
export type RunDetail = z.infer<typeof runDetailSchema>;
