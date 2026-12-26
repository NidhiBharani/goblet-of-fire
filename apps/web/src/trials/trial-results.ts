import type { TrialAnswer, TrialResult } from '@goblet/api/trial';

type Tone = 'good' | 'bad' | 'warn';

/** The trial results as docs/prd/rules.md names them. */
export const trialResults: Record<TrialResult, { tone: Tone; label: string }> = {
  passed: { tone: 'good', label: 'Passed' },
  failed_wrong_result: { tone: 'bad', label: 'Failed: wrong result' },
  failed_out_of_budget: { tone: 'bad', label: 'Failed: out of steps, tokens or time' },
  failed_harness_crash: { tone: 'bad', label: 'Failed: harness crash' },
  failed_broke_container: { tone: 'bad', label: 'Failed: broke its own container' },
  failed_model_refused: { tone: 'bad', label: 'Failed: model refused or ran out of context' },
  not_scored_provider_fault: { tone: 'warn', label: 'Not scored: provider fault' },
  not_scored_container_fault: { tone: 'warn', label: 'Not scored: container fault' },
};

export const checkOutcomes: Record<
  TrialAnswer['checkResults'][number]['outcome'],
  { tone: Tone; label: string }
> = {
  passed: { tone: 'good', label: 'Passed' },
  failed: { tone: 'bad', label: 'Failed' },
  could_not_run: { tone: 'warn', label: 'Could not run' },
};
