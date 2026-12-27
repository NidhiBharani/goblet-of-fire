<script setup lang="ts">
import { computed } from 'vue';
import { scaleBetween } from './scale';

/** How one figure moved, the oldest value first. It only draws, so print the latest value beside it. */
const props = withDefaults(defineProps<{ values: number[]; colour?: string }>(), {
  colour: 'var(--accent)',
});
const HEIGHT = 32;
/** Room above and below for half the last mark. */
const EDGE = 4;
const points = computed(() => {
  const [low, high] = [Math.min(...props.values), Math.max(...props.values)];
  // Values that are all the same make a level line in the middle.
  const y = low === high ? () => 50 : scaleBetween(low, high);
  const x = scaleBetween(0, props.values.length - 1);
  return props.values.map((value, place) => ({
    x: x(place),
    y: HEIGHT - EDGE - (y(value) / 100) * (HEIGHT - 2 * EDGE),
  }));
});
const line = computed(() => points.value.map(({ x, y }) => `${String(x)},${String(y)}`).join(' '));
</script>

<template>
  <svg
    v-if="values.length > 1"
    :viewBox="`0 0 100 ${HEIGHT}`"
    preserveAspectRatio="none"
    :height="HEIGHT"
    :stroke="colour"
    fill="none"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <polyline :points="line" stroke-width="1.75" vector-effect="non-scaling-stroke" />
    <!-- A line of no length is a round mark that does not stretch with the drawing. -->
    <path
      :d="`M${String(points.at(-1)?.x ?? 0)},${String(points.at(-1)?.y ?? 0)}h0`"
      stroke-width="7"
      vector-effect="non-scaling-stroke"
    />
  </svg>
</template>

<style scoped>
svg {
  display: block;
  width: 100%;
  overflow: visible;
}
</style>
