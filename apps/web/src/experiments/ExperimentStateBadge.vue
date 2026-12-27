<script setup lang="ts">
import { experimentStateNames, type ExperimentState } from '@goblet/api/experiment';
import StateBadge from '../ui/StateBadge.vue';

defineProps<{ state: ExperimentState }>();

const tones = {
  draft: 'neutral',
  running: 'neutral',
  paused: 'warn',
  completed: 'good',
  cancelled: 'neutral',
} as const satisfies Record<ExperimentState, string>;

const signs: Partial<Record<ExperimentState, 'waiting' | 'live'>> = {
  draft: 'waiting',
  running: 'live',
};
</script>

<template>
  <StateBadge :tone="tones[state]" :sign="signs[state]">
    {{ experimentStateNames[state] }}
  </StateBadge>
</template>
