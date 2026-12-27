<script setup lang="ts">
import type { TrialResult, TrialState } from '@goblet/api/trial';
import StateBadge from '../ui/StateBadge.vue';
import { trialResults, trialStates } from './trial-results';

/** How a trial or an attempt ended, or its state while it has no result. */
defineProps<{ result: TrialResult | null | undefined; state: TrialState }>();
</script>

<template>
  <StateBadge v-if="result" :tone="trialResults[result].tone">{{
    trialResults[result].label
  }}</StateBadge>
  <StateBadge v-else :tone="trialStates[state].tone" :sign="trialStates[state].sign">{{
    trialStates[state].label
  }}</StateBadge>
</template>
