import { runEvidence } from '@goblet/api/dashboard';
import { configVersionSchema } from '@goblet/api/config';
import { experimentStateSchema } from '@goblet/api/experiment';
import { modelVersionSchema } from '@goblet/api/models';
import { z } from 'zod';
import { differences } from './trail';
import { showDayOf } from '../experiments/show-moment';
import { inWords } from '../ui/words';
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
/** Whether a run has all the results it will ever have. */
export const isOver = (state: string) => state === 'completed' || state === 'cancelled';
/** Why a run has no figure. Every page says it with these words. */
export function missingFigure(state: string, measure: keyof Measures): string {
  if (!isOver(state)) return 'Pending';
  return measure === 'passRate' ? 'No pass rate' : 'Unknown';
}
/** When the experiment of a run ended, or how far it is. */
export function endOf({ state, endedAt }: { state: string; endedAt: string | null }): string {
  if (!endedAt) return inWords(state);
  return (state === 'cancelled' ? 'Cancelled, ' : '') + showDayOf(endedAt);
}
const task = z.object({
  taskId: id,
  versionId: id,
  name: z.string(),
  number: z.number(),
  agent: named.nullable(),
  main: z.boolean(),
});
const row = measures.extend({
  ...runEvidence.shape,
  demo: z.boolean().optional(),
  id,
  number: z.number(),
  configVersion: configVersionSchema,
  experiment: named,
  role: z.enum(['baseline', 'reference', 'compared']),
  state: experimentStateSchema,
  endedAt: z.string().nullable(),
  verdict: verdict.nullable(),
  byAgent: z.array(measures.extend({ agentId: id })),
  byTask: z.array(measures.extend({ taskId: id })),
  taskVersions: z.array(task),
  taskSet: named.extend({ number: z.number() }).nullable().optional(),
  scoreVersion: z.number(),
  oracle: z.boolean().optional(),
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
/** Whether a task is in each of these runs. One that is not has no figure beside another. */
const isShared = (runs: Run[], taskId: string) =>
  runs.every((r) => r.taskVersions.some((t) => t.taskId === taskId));
/**
 * The agents and tasks of these runs with their figures in each. A task that is in every run and is
 * still left out of the totals stands last, with the reason.
 */
export function splits(runs: Run[], leftOutTasks: Detail['leftOutTasks']) {
  const reasons = new Map(leftOutTasks.map((t) => [t.taskId, t.why]));
  const all = new Map(runs.flatMap((r) => r.taskVersions.map((t) => [t.taskId, t] as const)));
  const tasks = [...all.values()].filter((t) => isShared(runs, t.taskId));
  const counted = tasks.filter((t) => !reasons.has(t.taskId));
  const agents = new Map(
    counted.flatMap(({ agent }) => (agent ? [[agent.id, agent.name] as const] : [])),
  );
  return {
    unshared: all.size - tasks.length,
    groups: [
      {
        title: 'By agent',
        rows: [...agents]
          .sort(([, a], [, b]) => a.localeCompare(b))
          .map(([id, name]) => ({
            id,
            name,
            reason: undefined,
            versions: undefined,
            values: runs.map((r) => r.byAgent.find((a) => a.agentId === id)),
          })),
      },
      {
        title: 'By task',
        rows: tasks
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
            versions: runs.map((r) => r.taskVersions.find((t) => t.taskId === id)),
            values: runs.map((r) => r.byTask.find((t) => t.taskId === id)),
          })),
      },
    ].filter(({ rows }) => rows.length),
  };
}
