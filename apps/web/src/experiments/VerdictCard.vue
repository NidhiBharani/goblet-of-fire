<script setup lang="ts">
import type { ComparisonMethod, ComparisonOutcome } from '@goblet/contracts';
import { computed } from 'vue';
import {
  describeRule,
  showPercent,
  showPoints,
  showPValue,
  verdictNames,
  type Verdict,
} from './verdict-words';
import VerdictBadge from './VerdictBadge.vue';

/** The verdict of one planned comparison and what it rests on, as the grading service gave it. */
const props = defineProps<{
  /** The label of the compared config. */
  label: string;
  outcome: ComparisonOutcome;
  method: ComparisonMethod;
  nameOf: (config: string) => string;
  /** In points, as planned. */
  minimumDifference: number | null;
  /** Set when trials awaiting diagnosis are left out. */
  leftOut: { trials: number; recorded: Verdict } | undefined;
}>();

const main = computed(() => props.outcome.main_tasks);
const count = (value: number, one: string, many = `${one}s`) =>
  `${value.toLocaleString('en')} ${value === 1 ? one : many}`;

const passRates = computed(() =>
  main.value
    ? [
        { name: 'Baseline', kind: 'baseline', rate: main.value.baseline_pass_rate },
        { name: props.label, kind: 'compared', rate: main.value.config_pass_rate },
      ]
    : [],
);
const failed = computed(() => {
  if (!main.value) return undefined;
  const { baseline, config, ratio } = main.value.failed_trials;
  const of = (side: typeof baseline) =>
    `${side.failed.toLocaleString('en')} of ${side.scored.toLocaleString('en')}`;
  const fewer =
    ratio !== null && ratio > 1
      ? `${ratio.toLocaleString('en', { maximumFractionDigits: 1 })} times fewer`
      : undefined;
  return { counts: `${of(baseline)} → ${of(config)}`, fewer };
});
const interval = computed(() => {
  if (!main.value) return undefined;
  const { level, low, high } = main.value.interval;
  return {
    level: showPercent(level),
    range: `${showPoints(100 * low)} to ${showPoints(100 * high)} points`,
    // The scale goes from -100 to +100 points.
    band: { left: `${String(50 + 50 * low)}%`, right: `${String(50 - 50 * high)}%` },
    middle: { left: `${String(50 + 50 * main.value.difference)}%` },
  };
});
</script>

<template>
  <section class="card stack" aria-label="Verdict">
    <h2>{{ label }} against the baseline <VerdictBadge :verdict="outcome.verdict" /></h2>
    <slot />
    <p v-if="leftOut" class="notice">
      {{ count(leftOut.trials, 'trial') }} awaiting diagnosis
      {{ leftOut.trials === 1 ? 'is' : 'are' }} left out. The recorded verdict counts
      {{ leftOut.trials === 1 ? 'it as a failure' : 'them as failures' }}:
      {{ verdictNames[leftOut.recorded] }}.
    </p>
    <div v-for="rule in outcome.stopped_by" :key="JSON.stringify(rule)" class="notice">
      <p>
        <b>{{ describeRule(rule, nameOf) }}</b>
      </p>
      <p>{{ rule.fix }}</p>
    </div>
    <p v-if="outcome.verdict === 'inconclusive' && main && main.largest_hidden_gap !== null">
      A difference of up to
      {{ (100 * main.largest_hidden_gap).toLocaleString('en', { maximumFractionDigits: 1 }) }}
      points could still be hidden.
    </p>
    <p v-if="outcome.verdict === 'same'">
      The whole interval lies inside the minimum difference<template
        v-if="minimumDifference !== null"
      >
        of {{ count(minimumDifference, 'point') }}</template
      >.
    </p>
    <template v-if="main && interval && failed">
      <dl class="figures">
        <div>
          <dt>Change</dt>
          <dd>{{ showPoints(main.points) }} points</dd>
        </div>
        <div>
          <dt>{{ interval.level }} interval</dt>
          <dd>{{ interval.range }}</dd>
        </div>
        <div>
          <dt>Raw p-value</dt>
          <dd>{{ showPValue(main.p_value) }}</dd>
        </div>
        <div v-if="main.corrected_p_value !== null">
          <dt>Corrected p-value</dt>
          <dd>{{ showPValue(main.corrected_p_value) }}</dd>
        </div>
        <div>
          <dt>Failed trials, main tasks</dt>
          <dd>
            {{ failed.counts }}
            <span v-if="failed.fewer" class="muted">{{ failed.fewer }}</span>
          </dd>
        </div>
      </dl>
      <h3>Pass rate, main tasks</h3>
      <dl class="rates">
        <div v-for="{ name, kind, rate } in passRates" :key="kind">
          <dt>{{ name }}</dt>
          <dd>{{ showPercent(rate) }}</dd>
          <div class="track" aria-hidden="true">
            <i :class="kind" :style="{ width: `${String(100 * rate)}%` }"></i>
          </div>
        </div>
      </dl>
      <!-- It draws the change and the interval that are above in figures. -->
      <div aria-hidden="true">
        <div class="scale">
          <i class="zero"></i>
          <i class="band" :style="interval.band"></i>
          <i class="point" :style="interval.middle"></i>
        </div>
        <div class="axis muted">
          <span>−100</span><span>−50</span><span>0</span><span>+50</span><span>+100</span>
        </div>
        <div class="axis muted">
          <span>Worse than baseline</span><span>Better than baseline</span>
        </div>
      </div>
      <p class="muted">
        Paired permutation test on {{ count(main.tasks, 'main task') }}, Holm-corrected for
        {{ count(method.comparisons, 'planned comparison') }}. Interval from
        {{ method.resamples.toLocaleString('en') }} resamples of tasks and trials.
      </p>
    </template>
  </section>
</template>

<style scoped>
h2 {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  font-size: 15px;
}

h3 {
  margin: 0;
  color: var(--muted);
  font-size: 13px;
  font-weight: 400;
}

b {
  font-weight: 600;
}

.notice {
  padding: 7px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--quiet);
}

dl {
  margin: 0;
}

dt {
  color: var(--muted);
  overflow-wrap: anywhere;
}

dd {
  margin: 0;
  font-weight: 600;
}

dd .muted {
  font-weight: 400;
}

.figures {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
  gap: 10px 16px;
  padding: 10px 0;
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
}

.rates {
  display: grid;
  gap: 8px;
}

.rates > div {
  display: grid;
  grid-template-columns: 120px minmax(0, 1fr) 48px;
  gap: 10px;
  align-items: center;
}

.rates dt {
  color: var(--text);
}

.rates dd {
  grid-column: 3;
  grid-row: 1;
  text-align: right;
}

.track {
  grid-column: 2;
  grid-row: 1;
  height: 16px;
  overflow: hidden;
  border-radius: 3px;
  background: var(--track);
}

.track i {
  display: block;
  height: 100%;
}

.baseline {
  background: var(--border-strong);
}

.compared {
  background: var(--accent);
}

.scale {
  position: relative;
  height: 22px;
}

.scale i {
  position: absolute;
}

.zero {
  top: 1px;
  bottom: 1px;
  left: 50%;
  width: 1px;
  background: var(--muted);
}

.band {
  top: 8px;
  height: 6px;
  min-width: 2px;
  border-radius: 3px;
  background: var(--border-strong);
}

.point {
  top: 4px;
  width: 14px;
  height: 14px;
  margin-left: -7px;
  border: 3px solid var(--accent);
  border-radius: 50%;
  background: var(--surface);
}

.axis {
  display: flex;
  justify-content: space-between;
}
</style>
