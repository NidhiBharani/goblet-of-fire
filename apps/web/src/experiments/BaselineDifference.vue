<script setup lang="ts">
import { configPartNames } from '@goblet/api/config-difference';
import type { PlannedComparison } from '@goblet/api/plan-review';
import { computed } from 'vue';
import StateLine from '../ui/StateLine.vue';

/** What a compared config changes from the baseline, and whether a cause can be named. */
const props = defineProps<{ comparison: PlannedComparison }>();

const names = computed(() =>
  props.comparison.differences
    .map((part, index) =>
      index === 0 ? configPartNames[part] : configPartNames[part].toLowerCase(),
    )
    .join(', '),
);
</script>

<template>
  <StateLine v-if="comparison.finding === 'matches'" tone="warn">Matches the baseline</StateLine>
  <template v-else>
    {{ names }}
    <StateLine v-if="comparison.finding === 'several differences'" class="cause" tone="warn"
      >The cause cannot be isolated</StateLine
    >
  </template>
</template>

<style scoped>
.cause {
  display: flex;
  color: var(--muted);
}
</style>
