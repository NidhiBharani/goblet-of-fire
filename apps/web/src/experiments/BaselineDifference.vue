<script setup lang="ts">
import { configPartNames } from '@goblet/api/config-difference';
import type { PlannedComparison } from '@goblet/api/plan-review';
import { computed } from 'vue';
import StateBadge from '../ui/StateBadge.vue';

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
  <StateBadge v-if="comparison.finding === 'matches'" tone="warn">Matches the baseline</StateBadge>
  <template v-else>
    {{ names }}
    <template v-if="comparison.finding === 'several differences'">
      <StateBadge tone="warn">More than one difference</StateBadge>
      <span class="muted cause">The cause cannot be isolated</span>
    </template>
  </template>
</template>

<style scoped>
.cause {
  display: block;
}
</style>
