<script setup lang="ts">
import { computed } from 'vue';
import { percent, scaleBetween } from './scale';

/**
 * A change with its interval on a line around no change. It only draws, so print the change and the
 * interval beside it. `axis` adds the scale and what its two sides mean.
 */
const props = withDefaults(
  defineProps<{
    low: number;
    high: number;
    value: number;
    /** The scale goes from minus this to plus this. */
    reach?: number;
    tone?: 'good' | 'bad' | 'warn' | 'neutral' | undefined;
    axis?: { below: string; above: string } | undefined;
  }>(),
  { reach: 100, tone: 'neutral' },
);
const x = computed(() => scaleBetween(-props.reach, props.reach));
const ticks = computed(() => [-1, -0.5, 0, 0.5, 1].map((part) => part * props.reach));
const say = (tick: number) =>
  (tick < 0 ? '−' : tick > 0 ? '+' : '') + Math.abs(tick).toLocaleString('en');
</script>

<template>
  <div class="plot" :class="tone" aria-hidden="true">
    <div class="line">
      <svg height="22">
        <line class="track" x1="0" x2="100%" y1="11" y2="11" />
        <template v-if="axis">
          <line
            v-for="tick in ticks"
            :key="tick"
            class="tick"
            :x1="percent(x(tick))"
            :x2="percent(x(tick))"
            y1="5"
            y2="17"
          />
        </template>
        <line class="zero" x1="50%" x2="50%" y1="1" y2="21" />
        <line class="interval" :x1="percent(x(low))" :x2="percent(x(high))" y1="11" y2="11" />
        <circle :cx="percent(x(value))" cy="11" r="5.5" />
      </svg>
    </div>
    <template v-if="axis">
      <div class="axis muted">
        <span v-for="tick in ticks" :key="tick">{{ say(tick) }}</span>
      </div>
      <div class="axis muted">
        <span>{{ axis.below }}</span><span>{{ axis.above }}</span>
      </div>
    </template>
  </div>
</template>

<style scoped>
.plot {
  --mark: var(--neutral-solid);

  min-width: 120px;
}

.good {
  --mark: var(--good-solid);
}

.bad {
  --mark: var(--bad-solid);
}

.warn {
  --mark: var(--warn-solid);
}

/* Room for half a mark at either end. */
.line {
  padding: 0 7px;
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

.tick {
  stroke: var(--border-strong);
}

.zero {
  stroke: var(--rule);
}

.interval {
  stroke: var(--mark);
  stroke-width: 7;
  stroke-linecap: round;
}

circle {
  fill: var(--surface);
  stroke: var(--mark);
  stroke-width: 3;
}

.axis {
  display: flex;
  justify-content: space-between;
}
</style>
