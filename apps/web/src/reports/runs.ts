import {
  runComparisonSchema,
  runDetailSchema,
  runHistorySchema,
  type Run,
  type RunDetail,
  type RunMeasures,
} from '@goblet/api/runs';
import { z } from 'zod';
import { differences } from './trail';
import { showDayOf } from '../experiments/show-moment';
import { inWords } from '../ui/words';
import { showPercent } from '../experiments/verdict-words';
import { dollars } from '../experiments/result-figures';
import { showCount, showDuration } from '../trials/trace-figures';

type Figure = 'passRate' | 'costPerTrial' | 'medianTime' | 'tokensPerTrial';
export const runsAnswer = z.union([
  runHistorySchema,
  runComparisonSchema.extend({ differences }),
  runDetailSchema,
]);

export function traceFigure(row: RunMeasures, key: Figure) {
  const trace = row.trace;
  if (!trace || row[key]) return;
  const cost = key === 'costPerTrial';
  if (!cost && key !== 'tokensPerTrial') return;
  const value = cost ? trace.usd : trace.tokens;
  if (value === null) return;
  const used = cost ? trace.priced : trace.recorded;
  return {
    value,
    text: cost ? '≈ ' + dollars(value) : showCount(Math.round(value)),
    partial:
      used < trace.calls ? `Partial · ${String(used)}/${String(trace.calls)} calls` : undefined,
  };
}

export const measuresInOrder: {
  key: Figure;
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
export function missingFigure(state: string, measure: Figure): string {
  if (!isOver(state)) return 'Pending';
  return measure === 'passRate' ? 'No pass rate' : 'Unknown';
}
/** When the experiment of a run ended, or how far it is. */
export function endOf({ state, endedAt }: { state: string; endedAt: string | null }): string {
  if (!endedAt) return inWords(state);
  return (state === 'cancelled' ? 'Cancelled, ' : '') + showDayOf(endedAt);
}
/** Keep each experiment together and its baseline first, as in the dashboard legend. */
export function groupExperiments<T extends Pick<Run, 'experiment' | 'role' | 'endedAt' | 'number'>>(
  runs: T[],
) {
  const groups = new Map<string, T[]>();
  for (const run of runs) {
    const group = groups.get(run.experiment.id);
    if (group) group.push(run);
    else groups.set(run.experiment.id, [run]);
  }
  return [...groups.values()]
    .map((group) =>
      group.sort(
        (a, b) =>
          Number(b.role === 'baseline') - Number(a.role === 'baseline') || a.number - b.number,
      ),
    )
    .flatMap((runs) => (runs[0] ? [{ first: runs[0], runs }] : []))
    .sort(
      ({ first: a }, { first: b }) =>
        (b.endedAt ?? '').localeCompare(a.endedAt ?? '') || b.number - a.number,
    );
}

const ofTasks = <T extends { taskId: string }>(rows: T[]) =>
  new Map(rows.map((t) => [t.taskId, t]));

/**
 * The tasks of these runs with their figures in each. A task that is in every run and is
 * still left out of the totals stands last, with the reason.
 */
export function taskFigures(
  runs: Run[],
  leftOutTasks: RunDetail['leftOutTasks'],
  overview = false,
) {
  const reasons = new Map(leftOutTasks.map((t) => [t.taskId, t.why]));
  // A map for each run, as looking through 600 tasks for each cell of 40 runs is slow.
  const versions = runs.map((r) => ofTasks(r.taskVersions));
  const values = runs.map((r) => ofTasks(r.byTask));
  const all = new Map(versions.flatMap((tasks) => [...tasks]));
  // Pairs display only shared tasks. The overview includes every task.
  const tasks = [...all.values()].filter(
    (t) => overview || versions.every((tasks) => tasks.has(t.taskId)),
  );
  // A task can be excluded in one experiment but scored in another.
  const firstColumn = new Map<string, number>();
  if (overview) {
    for (const [column, run] of runs.entries()) {
      for (const { taskId } of run.taskVersions) {
        if (!firstColumn.has(taskId)) firstColumn.set(taskId, column);
      }
      for (const t of run.byTask) reasons.delete(t.taskId);
    }
  }
  return {
    unshared: all.size - tasks.length,
    rows: tasks
      .sort(
        (a, b) =>
          (firstColumn.get(a.taskId) ?? 0) - (firstColumn.get(b.taskId) ?? 0) ||
          Number(reasons.has(a.taskId)) - Number(reasons.has(b.taskId)) ||
          Number(b.main) - Number(a.main) ||
          a.name.localeCompare(b.name),
      )
      .map(({ taskId: id, name }) => ({
        id,
        name,
        reason: reasons.get(id),
        versions: versions.map((tasks) => tasks.get(id)),
        values: values.map((tasks) => tasks.get(id)),
      })),
  };
}
