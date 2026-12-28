import { experimentSchema, experimentTrialsSchema } from '@goblet/api/experiment';
import type { TrialAnswer } from '@goblet/api/trial';
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
import { labelPlan } from '../experiments/plan-labels';

interface Which {
  projectId: string;
  trial: TrialAnswer;
  experimentId: string;
}

/**
 * The trials of a trial's task in its experiment, by config with the baseline first, scored as on
 * the page they are for. The API gives none until the experiment has ended.
 */
export function useTaskTrials(which: Which) {
  const route = useRoute();
  const { choice } = useAwaitingDiagnosis();
  const address = () => `/projects/${which.projectId}/experiments/${which.experimentId}`;
  const parameters = computed(() => {
    const params = new URLSearchParams({
      task: which.trial.task.versionId,
      'awaiting-diagnosis': choice.value,
    });
    for (const key of ['scoreVersion', 'scoring']) {
      const value = route.query[key];
      if (typeof value === 'string') params.set(key, value);
    }
    return params.toString();
  });
  const { data: experiment, failure, retry } = useAnswer(address, experimentSchema);
  const {
    data: trials,
    failure: missing,
    retry: retryTrials,
    readAgain,
  } = useAnswer(() => `${address()}/trials?${parameters.value}`, experimentTrialsSchema);

  const configs = computed(() => {
    if (!experiment.value) return [];
    const labels = labelPlan(experiment.value.plan);
    // The recorded pages of the demo answer without the filter of the address.
    const ofTask = trials.value?.filter(
      ({ taskVersionId }) => taskVersionId === which.trial.task.versionId,
    );
    return Object.entries(Object.groupBy(ofTask ?? [], (one) => one.configVersionId))
      .map(([id, ofConfig = []]) => {
        const count = (as: string) => ofConfig.filter(({ countsAs }) => countsAs === as).length;
        return {
          id,
          name: labels.name(id),
          place: labels.place(id),
          trials: ofConfig.toSorted((a, b) => a.index - b.index),
          passed: count('passed'),
          scored: count('passed') + count('failed'),
          notScored: count('not-scored'),
        };
      })
      .sort((a, b) => a.place - b.place);
  });
  return {
    experiment,
    configs,
    failure: computed(() => failure.value ?? missing.value),
    retry: computed(() => [retry.value, retryTrials.value]),
    readAgain,
  };
}
