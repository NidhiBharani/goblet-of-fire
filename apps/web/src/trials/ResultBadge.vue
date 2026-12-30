<script setup lang="ts">
import type { TrialResult, TrialState } from '@goblet/api/trial';
import StateBadge from '../ui/StateBadge.vue';
import { trialResults, trialStates } from './trial-results';

/** How a trial or an attempt ended, or its state while it has no result. The slot takes the place of the words. */
defineProps<{ result: TrialResult | null | undefined; state?: TrialState }>();
</script>

<template>
  <StateBadge v-if="result" :tone="trialResults[result].tone"
    ><slot>{{ trialResults[result].label }}</slot></StateBadge
  >
  <StateBadge v-else-if="state" :tone="trialStates[state].tone" :sign="trialStates[state].sign"
    ><slot>{{ trialStates[state].label }}</slot></StateBadge
  >
</template>
