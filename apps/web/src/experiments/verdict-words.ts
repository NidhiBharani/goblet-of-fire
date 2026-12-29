import type { ComparisonOutcome, StoppingRule } from '@goblet/contracts';

export type Verdict = ComparisonOutcome['verdict'];

export const verdictNames: Record<Verdict, string | null> = {
  better: 'Better',
  worse: 'Worse',
  inconclusive: null,
  same: 'Same',
  no_verdict: 'No verdict',
};

/** The colours of a verdict and of what it rests on. */
export const verdictTones = {
  better: 'good',
  worse: 'bad',
  inconclusive: 'neutral',
  same: 'neutral',
  no_verdict: 'neutral',
} as const satisfies Record<Verdict, string>;

/** A fraction, as 90.9%. */
export function showPercent(fraction: number): string {
  return fraction.toLocaleString('en', { style: 'percent', maximumFractionDigits: 1 });
}

/** Points with their sign, as +62.5 or −20. */
export function showPoints(points: number): string {
  return points
    .toLocaleString('en', { signDisplay: 'exceptZero', maximumFractionDigits: 1 })
    .replace('-', '−');
}

/** As −33.3 to +20 points, from an interval in fractions. */
export function showInterval({ low, high }: { low: number; high: number }): string {
  return `${showPoints(100 * low)} to ${showPoints(100 * high)} points`;
}

/** As 0.00195. */
export function showPValue(value: number): string {
  return value.toLocaleString('en', { maximumSignificantDigits: 3 });
}

/** The same for a reader without statistics: how often chance alone would show such a difference. */
export function showChance(value: number): string {
  if (value > 0.5) return 'More than 1 in 2';
  return `1 in ${(1 / value).toLocaleString('en', { maximumSignificantDigits: 2 })}`;
}

/** Which rule stopped a verdict, in words. `nameOf` gives the name of a config from its id. */
export function describeRule(rule: StoppingRule, nameOf: (config: string) => string): string {
  switch (rule.rule) {
    case 'too_few_main_tasks': {
      const { main_tasks: tasks, needed } = rule;
      if (tasks === 0) return `No main task was compared, and a verdict needs ${String(needed)}.`;
      const compared = tasks === 1 ? '1 main task was' : `${String(tasks)} main tasks were`;
      return `Only ${compared} compared, and a verdict needs ${String(needed)}.`;
    }
    case 'too_many_unscored': {
      const { config, share, unscored, trials, maximum } = rule;
      const counted = `${unscored.toLocaleString('en')} of ${trials.toLocaleString('en')}`;
      return `${showPercent(share)} of the trials of ${nameOf(config)} have no score (${counted}), over the maximum of ${showPercent(maximum)}.`;
    }
    case 'flips_if_missing_failed': {
      const [now, then] = [verdictNames[rule.verdict], verdictNames[rule.verdict_if_failed]];
      if (!then)
        return now
          ? `Counting the missing trials as failures would remove the evidence for ${now}.`
          : 'The comparison depends on how missing trials are counted.';
      if (!now) return `Counting the missing trials as failures would give a verdict of ${then}.`;
      return `The verdict would change from ${now} to ${then} if the missing trials were failures.`;
    }
    case 'shared_memory':
      return 'The trials share memory and are not independent.';
    case 'cancelled':
      return 'The experiment was cancelled.';
    case 'not_planned':
      return 'No verdict was planned for this group.';
  }
}

/** How the tasks were reviewed, as "20 tasks reviewed, 4 tasks not reviewed". */
export function describeReviews(reviews: { review: { label: string } }[]): string {
  const counts = new Map<string, number>();
  for (const { review } of reviews) counts.set(review.label, (counts.get(review.label) ?? 0) + 1);
  return [...counts]
    .map(([label, tasks]) => `${String(tasks)} ${tasks === 1 ? 'task' : 'tasks'} ${label}`)
    .join(', ');
}
