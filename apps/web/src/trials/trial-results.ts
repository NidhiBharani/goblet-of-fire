import type { TrialAnswer, TrialResult, TrialState } from '@goblet/api/trial';

type Tone = 'good' | 'bad' | 'warn';

export const trialStates: Record<TrialState, { tone: 'neutral' | 'bad'; label: string }> = {
  planned: { tone: 'neutral', label: 'Planned' },
  queued: { tone: 'neutral', label: 'Queued' },
  running: { tone: 'neutral', label: 'Running' },
  completed: { tone: 'neutral', label: 'Completed' },
  timed_out: { tone: 'bad', label: 'Timed out' },
  fault: { tone: 'bad', label: 'Fault' },
  graded: { tone: 'neutral', label: 'Graded' },
  cancelled: { tone: 'neutral', label: 'Cancelled' },
};

/** The trial results as docs/prd/rules.md and ADR-0011 name them. */
export const trialResults: Record<TrialResult, { tone: Tone; label: string }> = {
  failed_diagnosed: { tone: 'bad', label: 'Failed (diagnosed)' },
  not_scored_task_fault: { tone: 'warn', label: 'Not scored: task fault' },
  not_scored_platform_fault: { tone: 'warn', label: 'Not scored: platform fault' },
  passed: { tone: 'good', label: 'Passed' },
  failed_wrong_result: { tone: 'bad', label: 'Failed: wrong result' },
  failed_out_of_budget: { tone: 'bad', label: 'Failed: out of steps, tokens or time' },
  failed_harness_crash: { tone: 'bad', label: 'Failed: harness crash' },
  failed_broke_container: { tone: 'bad', label: 'Failed: broke its own container' },
  failed_model_refused: { tone: 'bad', label: 'Failed: model refused or ran out of context' },
  failed_awaiting_diagnosis: { tone: 'bad', label: 'Failed: awaiting diagnosis' },
  not_scored_judge_fault: { tone: 'warn', label: 'Not scored: judge fault' },
  not_scored_settings_mismatch: { tone: 'warn', label: 'Not scored: settings mismatch' },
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
