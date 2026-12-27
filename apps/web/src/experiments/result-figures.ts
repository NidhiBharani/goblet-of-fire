import type { ChangesFromBaseline, GroupFigures } from '@goblet/contracts';
import { showCount, showDuration } from '../trials/trace-figures';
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
export function dollars(value: number | null) {
  return value === null
    ? 'Unknown'
    : value.toLocaleString('en-US', {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: 10,
      });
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
      ? showCount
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
    change,
    interval: showPercent(level) + ' interval',
    range: format(low) + ' to ' + (high === null ? 'no upper limit' : format(high)),
  };
}
