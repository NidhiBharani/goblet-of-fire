<script setup lang="ts">
import { experimentStateNames, type ExperimentState } from '@goblet/api/experiment';
import StateBadge from '../ui/StateBadge.vue';

defineProps<{ state: ExperimentState }>();

const looks = {
  draft: { tone: 'neutral', sign: 'waiting' },
  running: { tone: 'warn', sign: 'live' },
  paused: { tone: 'warn', sign: 'waiting' },
  completed: { tone: 'good' },
  cancelled: { tone: 'neutral', sign: 'over' },
} as const satisfies Record<ExperimentState, object>;
</script>

<template>
  <StateBadge v-bind="looks[state]">
    {{ experimentStateNames[state] }}
  </StateBadge>
</template>
