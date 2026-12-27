import type { SampleSize } from '@goblet/api/sample-size';
import { counted } from '../ui/words';

export { counted };

const tenths = (value: number) => String(Math.round(value * 1_000) / 10);

/** A pass rate as people enter it: 0.95 is 95. */
export function percentOf(passRate: number): number {
  return Number((passRate * 100).toFixed(6));
}

/** A difference between two pass rates: 0.04 is 4 points. */
export function pointsOf(difference: number | null): string {
  return difference === null ? 'Needs a main task' : `${tenths(difference)} points`;
}

export function trialsWords(trials: number): string {
  return `${counted(trials, 'trial')} per main task`;
}

export function tasksRequired({ result }: SampleSize): string {
  const { tasks_required: required } = result.simulated;
  if (required === 'no_gap') return 'No gap to detect';
  if (required === 'too_many') {
    return `More than ${counted(result.method.most_tasks, 'main task')} required`;
  }
  return `${counted(required, 'main task')} required`;
}

/** What the gap an experiment observed would have taken, beside what the experiment had. */
export function observedGapWords(size: SampleSize): string {
  const { baseline_pass_rate: before, expected_pass_rate: after, tasks, trials } = size.request;
  const { simulated, method } = size.result;
  const { tasks_required: required } = simulated;
  if (required === 'no_gap') return noObservedGap;
  const needed =
    required === 'too_many'
      ? `more than ${counted(method.most_tasks, 'main task')}`
      : counted(required, 'main task');
  const gap = pointsOf(Math.abs(after - before));
  return `Detecting the observed gap of ${gap} requires ${needed}, at ${trialsWords(trials)}. This experiment has ${tasks.toLocaleString('en')}.`;
}

export const noObservedGap = 'No gap was observed between the two pass rates.';

/** Whether the plan's main tasks are enough, or else the gap they could detect. */
export function sufficiency({ request, result }: SampleSize): {
  tone: 'good' | 'warn';
  text: string;
} {
  const { main_tasks: enough, detectable_gap: gap } = result.simulated;
  const selected = `${counted(request.tasks, 'main task')} selected.`;
  if (enough === 'sufficient') return { tone: 'good', text: `${selected} Sufficient.` };
  if (enough === 'no_gap') return { tone: 'warn', text: 'The two pass rates are equal.' };
  if (!gap) return { tone: 'warn', text: `${selected} No gap is detectable with so few.` };
  const [change, orMore] = gap.difference < 0 ? ['drop', 'lower'] : ['rise', 'higher'];
  const rate = tenths(gap.pass_rate);
  return {
    tone: 'warn',
    text: `${selected} Only a ${change} to about ${rate}% or ${orMore} is detectable.`,
  };
}

/** What was asked, apart from the main tasks and the trials. */
export function questionWords({ request }: SampleSize): string {
  const { baseline_pass_rate: before, expected_pass_rate: after } = request;
  const rates = `${String(percentOf(before))}% to ${String(percentOf(after))}%`;
  return `${rates}, ${counted(request.comparisons, 'comparison')}`;
}

/** How the tasks required were worked out. */
export function methodWords({ request, result }: SampleSize): string {
  const runs = result.method.runs.toLocaleString('en');
  const comparisons = counted(request.comparisons, 'comparison');
  return `From ${runs} simulated runs, for a gap found ${tenths(result.method.power)}% of the time, at ${tenths(request.level)}% confidence with ${comparisons}.`;
}
