<script setup lang="ts">
import StateBadge from '../ui/StateBadge.vue';
import type { Badge } from './states';

/** A state of `states.ts` as a badge. */
defineProps<{ state: Badge }>();
</script>

<template>
  <StateBadge :tone="state.tone" :sign="state.sign">{{ state.text }}</StateBadge>
</template>
