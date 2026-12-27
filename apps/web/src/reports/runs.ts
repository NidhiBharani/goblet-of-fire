import { configVersionSchema } from '@goblet/api/config';
import { experimentStateSchema } from '@goblet/api/experiment';
import { modelVersionSchema } from '@goblet/api/models';
import { z } from 'zod';
import { differences } from './trail';
import { showPercent } from '../experiments/verdict-words';
import { dollars } from '../experiments/result-figures';
import { showCount, showDuration } from '../trials/trace-figures';

const id = z.string();
const named = z.object({ id, name: z.string() });
export const verdict = z.enum(['better', 'worse', 'inconclusive', 'same', 'no_verdict']);
const figure = z
  .object({
    value: z.number(),
    interval: z.object({ low: z.number(), high: z.number().nullable(), level: z.number() }),
  })
  .nullable();
const measures = z.object({
  passRate: figure,
  costPerTrial: figure,
  medianTime: figure,
  tokensPerTrial: figure,
});
type Measures = z.infer<typeof measures>;
export const measuresInOrder: {
  key: keyof Measures;
  label: string;
  format: (v: number) => string;
}[] = [
  { key: 'passRate', label: 'Pass rate', format: showPercent },
  { key: 'costPerTrial', label: 'Cost per trial', format: dollars },
  { key: 'medianTime', label: 'Median time', format: showDuration },
  { key: 'tokensPerTrial', label: 'Tokens per trial', format: (n) => showCount(Math.round(n)) },
];
const task = z.object({
  taskId: id,
  versionId: id,
  name: z.string(),
  number: z.number(),
  agent: named,
  main: z.boolean(),
});
const row = measures.extend({
  demo: z.boolean().optional(),
  id,
  number: z.number(),
  configVersion: configVersionSchema,
  experiment: named,
  role: z.enum(['baseline', 'compared']),
  state: experimentStateSchema,
  endedAt: z.string().nullable(),
  verdict: verdict.nullable(),
  byAgent: z.array(measures.extend({ agentId: id })),
  byTask: z.array(measures.extend({ taskId: id })),
  taskVersions: z.array(task),
  scoreVersion: z.number(),
  judge: z
    .object({ scoreVersionId: id, modelEntryId: id, realModel: z.string().nullable() })
    .nullable(),
  revised: z.object({ verdict }).nullable(),
});
export type Run = z.infer<typeof row>;
const leftOutTasks = z.array(
  z.object({ taskId: id, name: z.string(), why: z.string(), rescore: z.boolean() }),
);
export const runsAnswer = z.union([
  z.object({
    runs: row.array(),
    sharedTasks: z.array(z.object({ name: z.string(), rescored: z.boolean() })),
    leftOutTasks,
  }),
  z.object({
    a: row,
    b: row,
    differences,
    planned: z.boolean(),
    verdict: verdict.nullable(),
    taskChanges: z.array(
      z.object({
        taskId: id,
        name: z.string(),
        before: z.number(),
        after: z.number(),
        change: z.number(),
      }),
    ),
    leftOutTasks,
  }),
  row.extend({
    modelEntry: modelVersionSchema.nullable(),
    harnessBuild: named.extend({ version: z.string() }),
    taskSet: named.extend({ number: z.number() }).nullable(),
    leftOutTasks,
    taskVersions: z.array(
      task.extend({
        checks: z.array(z.object({ name: z.string(), type: z.string() })),
        rubric: z.object({
          criteria: z.array(z.object({ text: z.string(), weight: z.number() })),
          passMark: z.number(),
        }),
      }),
    ),
  }),
]);
export type Detail = Extract<z.infer<typeof runsAnswer>, { id: string }>;
/** Every agent and task of these runs with its figures in each, those left out of the totals last. */
export function splits(runs: Run[], leftOutTasks: Detail['leftOutTasks']) {
  const reasons = new Map(leftOutTasks.map((t) => [t.taskId, t.why]));
  const tasks = new Map(runs.flatMap((r) => r.taskVersions.map((t) => [t.taskId, t] as const)));
  const agents = new Map([...tasks.values()].map((t) => [t.agent.id, t.agent.name]));
  return [
    {
      title: 'By agent',
      rows: [...agents]
        .sort(([, a], [, b]) => a.localeCompare(b))
        .map(([id, name]) => ({
          id,
          name,
          reason: undefined,
          values: runs.map((r) => r.byAgent.find((a) => a.agentId === id)),
        }))
        .filter(({ values }) => values.some(Boolean)),
    },
    {
      title: 'By task',
      rows: [...tasks.values()]
        .sort(
          (a, b) =>
            Number(reasons.has(a.taskId)) - Number(reasons.has(b.taskId)) ||
            Number(b.main) - Number(a.main) ||
            a.name.localeCompare(b.name),
        )
        .map(({ taskId: id, name }) => ({
          id,
          name,
          reason: reasons.get(id),
          values: runs.map((r) => r.byTask.find((t) => t.taskId === id)),
        })),
    },
  ];
}
