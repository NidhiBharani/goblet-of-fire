<script setup lang="ts">
import type { TrialAnswer } from '@goblet/api/trial';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { useTaskTrials } from './task-trials';

/** From a failed trial to it beside a passing one. A comparison is always of two configs. */
const props = defineProps<{ projectId: string; trial: TrialAnswer; experimentId: string }>();
const { experiment, configs } = useTaskTrials(props);

/** The two trials, with the config that is first in the plan on the left, as on Results. */
const pair = computed(() => {
  // The comparison reads the results of its task, which only a completed experiment has.
  if (experiment.value?.state !== 'completed') return undefined;
  const own = configs.value.findIndex(({ id }) => id === props.trial.config.versionId);
  for (const [place, { trials }] of configs.value.entries()) {
    const passed = trials.find(({ countsAs }) => countsAs === 'passed');
    if (own === -1 || place === own || !passed) continue;
    return place < own
      ? { left: passed.id, right: props.trial.id }
      : { left: props.trial.id, right: passed.id };
  }
  return undefined;
});
</script>

<template>
  <RouterLink
    v-if="pair"
    class="button primary"
    :to="{ name: 'trial-comparison', params: { projectId }, query: pair }"
    >Compare with passing trial</RouterLink
  >
</template>
