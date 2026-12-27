<script setup lang="ts">
import { percent, scaleBetween } from './scale';

/**
 * A pass rate with its interval on an upright scale from 0% to 100%. Side by side, one in each column
 * of a table, they read as one chart. It only draws, so print the figures in the same column.
 * Without a rate it draws the scale alone. `bar` draws the rate as a column of that colour.
 */
defineProps<{
  /** All from 0 to 1. */
  rate?: { value: number; low: number; high: number } | undefined;
  bar?: string | undefined;
}>();
const y = scaleBetween(1, 0);
</script>

<template>
  <svg height="140" aria-hidden="true">
    <line v-for="at in [0, 0.5, 1]" :key="at" x2="100%" :y1="percent(y(at))" :y2="percent(y(at))" />
    <rect
      v-if="rate && bar"
      x="50%"
      width="28"
      :y="percent(y(rate.value))"
      :height="percent(100 * rate.value)"
      :fill="bar"
    />
    <template v-if="rate">
      <line
        :class="bar ? 'whisker' : 'interval'"
        x1="50%"
        x2="50%"
        :y1="percent(y(rate.low))"
        :y2="percent(y(rate.high))"
      />
      <circle v-if="!bar" cx="50%" :cy="percent(y(rate.value))" r="5" />
    </template>
  </svg>
</template>

<style scoped>
svg {
  display: block;
  width: 100%;
  overflow: visible;
}

line {
  stroke: var(--border);
}

.interval {
  stroke: var(--accent);
  stroke-width: 5;
  stroke-linecap: round;
  opacity: 0.35;
}

/* Its middle on the middle of the column. */
rect {
  transform: translateX(-14px);
}

.whisker {
  stroke: var(--text);
  stroke-width: 1.5;
}

circle {
  fill: var(--accent);
}
</style>
