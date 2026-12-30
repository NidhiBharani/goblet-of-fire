import type { SpendReport } from '@goblet/api/results';
import type { ChangesFromBaseline, GroupFigures } from '@goblet/contracts';
import { showCost, showCount, showDuration } from '../trials/trace-figures';
import { showPercent, showPoints } from './verdict-words';

export type Measure = keyof ChangesFromBaseline;
export const measureLabels: Record<Measure, string> = {
  pass_rate: 'Pass rate, all tasks',
  main_pass_rate: 'Pass rate, main tasks',
  other_pass_rate: 'Pass rate, other tasks',
  cost_per_trial_usd: 'Cost per trial',
  cost_per_passed_task_usd: 'Cost per passed task',
  median_duration_ms: 'Median time',
  tokens_per_trial: 'Tokens per trial',
};
/** What a summary of configs side by side shows. */
export const summaryMeasures: Measure[] = [
  'pass_rate',
  'cost_per_trial_usd',
  'cost_per_passed_task_usd',
  'median_duration_ms',
  'tokens_per_trial',
];

/** A sum that may not be known, written as every other cost. */
export function dollars(value: number | null) {
  return value === null ? 'Unknown' : showCost(value);
}

/** A formula of the API with its numbers as people read them. */
export function sayFormula(formula: string): string {
  return formula
    .replace(/(\d+)\.\d+(?= × (?:\$|unknown))/g, (n) => String(Math.round(Number(n))))
    .replace(/\d+(\.\d+)?/g, (number) =>
      Number(number).toLocaleString('en', { maximumFractionDigits: Number(number) < 100 ? 6 : 1 }),
    );
}

type Figures = Omit<GroupFigures, 'group' | 'grouping'>;
export function displayFigure(row: Figures, key: Measure) {
  const rate = key === 'pass_rate' || key === 'main_pass_rate' || key === 'other_pass_rate';
  const figure = rate ? row[key] : row.figures[key];
  if (figure.state === 'missing') {
    const labels = {
      no_task_mostly_scored: 'No pass rate',
      unknown: 'Unknown',
      no_passed_trial: 'No passed trial',
      no_scored_trial: 'No scored trial',
    };
    return { text: labels[figure.reason] };
  }
  const format = rate
    ? showPercent
    : key === 'tokens_per_trial'
      ? (tokens: number) => showCount(Math.round(tokens))
      : key === 'median_duration_ms'
        ? showDuration
        : dollars;
  const { level, low, high } = figure.interval;
  const difference = row.changes?.[key];
  const change =
    difference == null
      ? undefined
      : rate
        ? showPoints(100 * difference) + ' points'
        : difference === 0
          ? 'Same'
          : (difference > 0 ? '+' : '−') + format(Math.abs(difference));
  return {
    text: format(figure.value),
    value: figure.value,
    change,
    interval: showPercent(level) + ' interval',
    range: format(low) + ' to ' + (high === null ? 'no upper limit' : format(high)),
  };
}

export function displayCostFigure(
  row: Figures,
  key: Measure,
  estimate?: NonNullable<SpendReport['traceEstimates']>['leftOut'][string],
): { text: string; range?: string | undefined; interval?: string } {
  const original = displayFigure(row, key);
  if (key !== 'cost_per_trial_usd' && key !== 'cost_per_passed_task_usd') return original;
  const figure = row.figures[key];
  if (
    figure.state !== 'missing' ||
    figure.reason !== 'unknown' ||
    !estimate?.priced ||
    estimate.trials !== row.figures.trials
  )
    return original;
  const divisor = key === 'cost_per_trial_usd' ? estimate.trials : estimate.passed;
  if (!divisor) return original;
  return {
    text: '≈ ' + dollars(estimate.usd / divisor),
    range:
      estimate.priced < estimate.calls
        ? `Partial · ${String(estimate.priced)}/${String(estimate.calls)} calls`
        : undefined,
  };
}
