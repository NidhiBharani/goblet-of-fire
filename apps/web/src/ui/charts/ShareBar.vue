<script setup lang="ts">
import { percent, scaleBetween } from './scale';

/**
 * A share as a bar: a pass rate, or how much of a limit is used. It only draws, so print the figure
 * beside it.
 */
withDefaults(
  defineProps<{
    /** From 0 to 1. */
    share: number;
    colour?: string | undefined;
    /** Low, for progress and use of a limit. */
    thin?: boolean;
    /** With no track, for a count beside others on one scale: there is no whole to fill. */
    bare?: boolean;
    /** A line at this share, such as a pass mark. */
    mark?: number | undefined;
  }>(),
  { colour: 'var(--accent)' },
);
const x = scaleBetween(0, 1);
</script>

<template>
  <svg :height="thin ? 6 : bare ? 10 : 16" aria-hidden="true">
    <rect v-if="!bare" class="track" width="100%" height="100%" rx="3" />
    <rect :width="percent(x(share))" height="100%" rx="3" :fill="colour" />
    <line
      v-if="mark !== undefined"
      :x1="percent(x(mark))"
      :x2="percent(x(mark))"
      y1="0"
      y2="100%"
    />
  </svg>
</template>

<style scoped>
svg {
  display: block;
  width: 100%;
}

.track {
  fill: var(--track);
}

line {
  stroke: var(--text);
  stroke-width: 2;
}
</style>
