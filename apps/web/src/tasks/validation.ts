import type { TaskValidationAnswer } from '@goblet/api/task';
import { inWords } from '../ui/words';
import { workState, type Badge } from './states';

type Check = Pick<TaskValidationAnswer['checks'][number], 'name' | 'outcome' | 'unfinishedTrials'>;

const names: Record<string, string> = {
  reference_solution: 'Reference solution passes',
  untouched_workspace: 'Untouched workspace fails',
  good_replies: 'Good replies pass',
  bad_replies: 'Bad replies fail',
  memory_required: 'Cannot be solved with memory off',
};
/** What a check that passed says of a task, where "Passed" would say the opposite. */
const passed: Record<string, string> = {
  untouched_workspace: 'Failed as expected',
  bad_replies: 'Failed as expected',
  memory_required: 'Memory required',
};
const others = {
  failed: { tone: 'bad', text: 'Failed' },
  warning: { tone: 'warn', text: 'Warning' },
  not_run: { tone: 'neutral', text: 'Not run' },
} satisfies Record<string, Badge>;

/** What a validation of a task version checks. */
export function validationName(name: string): string {
  return names[name] ?? inWords(name);
}

export function validationResult({ name, outcome, unfinishedTrials }: Check): Badge {
  if (outcome === 'not_run' && unfinishedTrials) return workState('running');
  return outcome === 'passed' ? { tone: 'good', text: passed[name] ?? 'Passed' } : others[outcome];
}
