<script setup lang="ts">
import { experimentStateNames, type ExperimentState } from '@goblet/api/experiment';
import StateBadge from '../StateBadge.vue';

defineProps<{ state: ExperimentState }>();
</script>

<template>
  <StateBadge :tone="state === 'completed' ? 'good' : 'neutral'">
    {{ experimentStateNames[state] }}
  </StateBadge>
</template>
