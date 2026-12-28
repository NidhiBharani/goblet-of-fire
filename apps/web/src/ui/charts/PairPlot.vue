<script setup lang="ts">
import { computed } from 'vue';
import { configColour } from '../config-colour';
import { percent, scaleBetween } from './scale';

/** Two pass rates of one task on one line, the baseline as a ring. Print both beside it. */
const props = withDefaults(
  defineProps<{
    baseline: number;
    compared: number;
    /** The colour of the baseline, when it is not the experiment's own. */
    colour?: string;
  }>(),
  { colour: () => configColour(0) },
);
const x = scaleBetween(0, 1);
const tone = computed(() =>
  props.compared > props.baseline ? 'good' : props.compared < props.baseline ? 'bad' : 'neutral',
);
</script>

<template>
  <div class="plot" :class="tone" aria-hidden="true">
    <svg height="16">
      <line class="track" x1="0" x2="100%" y1="8" y2="8" />
      <line class="change" :x1="percent(x(baseline))" :x2="percent(x(compared))" y1="8" y2="8" />
      <circle class="ring" :cx="percent(x(baseline))" cy="8" r="5" :stroke="colour" />
      <circle class="dot" :cx="percent(x(compared))" cy="8" :r="tone === 'neutral' ? 2.5 : 5" />
    </svg>
  </div>
</template>

<style scoped>
.plot {
  --mark: var(--neutral-solid);

  min-width: 120px;
  padding: 0 7px;
}

.good {
  --mark: var(--good-solid);
}

.bad {
  --mark: var(--bad-solid);
}

svg {
  display: block;
  width: 100%;
  overflow: visible;
}

.track {
  stroke: var(--track);
  stroke-width: 2;
}

.change {
  stroke: var(--mark);
  stroke-width: 4;
  opacity: 0.45;
}

.ring {
  fill: var(--surface);
  stroke-width: 2.5;
}

.dot {
  fill: var(--mark);
}
</style>
