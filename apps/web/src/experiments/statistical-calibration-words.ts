import type { StatisticalCalibrationAnswer } from '@goblet/api/statistical-calibration';
import { counted, percentOf } from './sample-size-words';

type WorkedOut = Extract<StatisticalCalibrationAnswer, { state: 'worked_out' }>;
type CalibratedEffect = WorkedOut['result']['effects'][number];

interface EffectRow {
  effect: string;
  /** How often a verdict was found. */
  detected: string;
  tone: 'good' | 'warn' | 'neutral';
  reading: string;
}

/** A gap counts as detectable when this share of runs finds it, as in docs/prd/run-size.md. */
const RELIABLE = 0.8;

export function methodWords({ result }: WorkedOut): string {
  const { comparisons, resamples } = result.method;
  return `Method: a paired permutation test on per-task pass rates, with the Holm correction for ${counted(comparisons, 'comparison')}. Intervals come from ${resamples.toLocaleString('en')} bootstrap resamples of tasks and trials.`;
}

/** The design, and what was simulated for it. */
export function simulationWords({ request, result }: WorkedOut): string {
  const design = `${counted(request.tasks, 'main task')} with ${counted(request.trials, 'trial')} each`;
  return `Simulated results with a known answer for ${design}, ${counted(result.runs, 'run')} per effect`;
}

/** One row for each effect, in the order they were tried: none, large, medium and small. */
export function effectRows({ request, result }: WorkedOut): EffectRow[] {
  const sizes = ['Large', 'Medium', 'Small'];
  return result.effects.map((calibrated) => {
    const { baseline_pass_rate: before, config_pass_rate: after } = calibrated.effect;
    const isNone = before === after;
    const change = `${String(percentOf(before))}% to ${String(percentOf(after))}%`;
    return {
      effect: isNone ? 'No effect' : `${sizes.shift() ?? 'Another'} effect, ${change}`,
      ...(isNone ? falseVerdicts(calibrated, request) : foundVerdicts(calibrated)),
    };
  });
}

/** What would let a design get verdicts, when a rule stops every one of them. */
export function fixOf({ result }: WorkedOut): string | undefined {
  const fixes = result.effects.flatMap(({ stopped_by }) => stopped_by.map(({ fix }) => fix));
  return fixes.length === 0 ? undefined : [...new Set(fixes)].join(' ');
}

/** With several comparisons, one false verdict among them is one too many. */
function falseVerdicts(
  calibrated: CalibratedEffect,
  { comparisons, level, runs }: WorkedOut['request'],
): Omit<EffectRow, 'effect'> {
  const share = calibrated.any_false_verdict ?? 0;
  const detected = `${shareWords(share)}${comparisons > 1 ? ', in any comparison' : ''}`;
  if (isAlwaysStopped(calibrated)) return { detected, ...noVerdict };
  // The confidence level allows this many, and simulated runs stray from it by chance: by more than
  // three standard errors hardly ever.
  const allowed = 1 - level;
  const few = share <= allowed + 3 * Math.sqrt((allowed * level) / runs);
  return few
    ? { detected, tone: 'good', reading: 'Few false positives' }
    : { detected, tone: 'warn', reading: 'Too many false positives' };
}

function foundVerdicts(calibrated: CalibratedEffect): Omit<EffectRow, 'effect'> {
  // Every effect tried is a rise, so Worse would not have found it.
  const share = calibrated.verdicts.better;
  const detected = shareWords(share);
  if (isAlwaysStopped(calibrated)) return { detected, ...noVerdict };
  return share >= RELIABLE
    ? { detected, tone: 'good', reading: 'Reliable' }
    : {
        detected,
        tone: 'warn',
        reading: `Detected in fewer than ${String(RELIABLE * 100)}% of runs`,
      };
}

const noVerdict = { tone: 'neutral', reading: 'No verdict' } as const;

function isAlwaysStopped({ verdicts }: CalibratedEffect): boolean {
  return verdicts.no_verdict === 1;
}

/** Rounded to whole percent, but never to all or none of the runs when it was not. */
function shareWords(share: number): string {
  if (share === 0) return 'No run';
  if (share === 1) return 'Every run';
  if (share < 0.005) return 'Under 1% of runs';
  if (share >= 0.995) return 'Nearly every run';
  return `${String(Math.round(share * 100))}% of runs`;
}
