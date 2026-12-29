<script setup lang="ts">
import type { ComparisonMethod, ComparisonOutcome } from '@goblet/contracts';
import { computed } from 'vue';
import AppNote from '../ui/AppNote.vue';
import type { PlanLabels } from './plan-labels';
import RateComparison from './RateComparison.vue';
import TrialsLink from './TrialsLink.vue';
import {
  describeRule,
  showInterval,
  showPercent,
  showPoints,
  showPValue,
  verdictNames,
  verdictTones,
  type Verdict,
} from './verdict-words';
import VerdictBadge from './VerdictBadge.vue';

/** The verdict of one planned comparison and what it rests on, as the grading service gave it. */
const props = defineProps<{
  outcome: ComparisonOutcome;
  method: ComparisonMethod;
  labels: PlanLabels;
  /** In percent, as planned. */
  confidenceLevel: number;
  /** In points, as planned. */
  minimumDifference: number | null;
  /** Set when trials awaiting diagnosis are left out. */
  leftOut: { trials: number; recorded: Verdict } | undefined;
}>();

const pair = computed(() => [props.outcome.reference, props.outcome.config].join(','));
/** The trials behind the figures of this comparison. */
const evidence = computed(() => ({ pair: pair.value, main: 'true', 'counts-as': 'scored' }));
const main = computed(() => props.outcome.main_tasks);
const count = (value: number, one: string, many = `${one}s`) =>
  `${value.toLocaleString('en')} ${value === 1 ? one : many}`;

const failed = computed(() => {
  if (!main.value) return undefined;
  const { baseline, config, ratio } = main.value.failed_trials;
  const of = (side: typeof baseline) =>
    `${side.failed.toLocaleString('en')} of ${side.scored.toLocaleString('en')}`;
  const times = (value: number) =>
    `${value.toLocaleString('en', { maximumFractionDigits: 1 })} times`;
  const change =
    ratio === null || ratio === 0 || ratio === 1
      ? undefined
      : ratio > 1
        ? `${times(ratio)} fewer`
        : `${times(1 / ratio)} as many`;
  return { counts: `${of(baseline)} → ${of(config)}`, change };
});
const threshold = computed(() => showPValue((100 - props.confidenceLevel) / 100));
</script>

<template>
  <section class="card verdict" :class="verdictTones[outcome.verdict]" aria-label="Verdict">
    <div class="finding stack">
      <h2>
        {{ labels.name(outcome.config) }} against {{ labels.inSentence(outcome.reference) }}
        <VerdictBadge :verdict="outcome.verdict" />
      </h2>
      <AppNote v-for="rule in outcome.stopped_by" :key="JSON.stringify(rule)">
        <p>
          <b
            ><TrialsLink :filters="{ pair, main: 'true' }">{{
              describeRule(rule, labels.inSentence)
            }}</TrialsLink></b
          >
        </p>
        <p>{{ rule.fix }}</p>
      </AppNote>
      <p v-if="outcome.verdict === 'inconclusive' && main && main.largest_hidden_gap !== null">
        A difference of up to
        <TrialsLink :filters="{ ...evidence }"
          >{{
            (100 * main.largest_hidden_gap).toLocaleString('en', { maximumFractionDigits: 1 })
          }}
          points</TrialsLink
        >
        could still be hidden.
      </p>
      <p v-if="outcome.verdict === 'same'">
        The whole interval lies inside the minimum difference<template
          v-if="minimumDifference !== null"
        >
          of {{ count(minimumDifference, 'point') }}</template
        >.
      </p>
      <dl v-if="main && failed" class="figures">
        <div>
          <dt>Change</dt>
          <dd class="change">
            <TrialsLink :filters="{ ...evidence }">{{ showPoints(main.points) }} points</TrialsLink>
          </dd>
        </div>
        <div>
          <dt>{{ showPercent(main.interval.level) }} interval</dt>
          <dd>
            <TrialsLink :filters="{ ...evidence }">{{ showInterval(main.interval) }}</TrialsLink>
          </dd>
        </div>
        <div v-if="main.corrected_p_value !== null">
          <dt>Corrected p-value</dt>
          <dd>
            <TrialsLink :filters="{ ...evidence }">{{
              showPValue(main.corrected_p_value)
            }}</TrialsLink>
          </dd>
        </div>
        <div>
          <dt>Raw p-value</dt>
          <dd>
            <TrialsLink :filters="{ ...evidence }">{{ showPValue(main.p_value) }}</TrialsLink>
          </dd>
        </div>
        <div class="wide">
          <dt>Failed trials, main tasks</dt>
          <dd class="failed">
            <TrialsLink :filters="{ pair, main: 'true', 'counts-as': 'failed' }">{{
              failed.counts
            }}</TrialsLink>
            <span v-if="failed.change" class="muted">{{ failed.change }}</span>
          </dd>
        </div>
      </dl>
      <slot />
      <AppNote v-if="leftOut">
        <TrialsLink :filters="{ only: 'awaiting' }">{{
          count(leftOut.trials, 'trial')
        }}</TrialsLink>
        awaiting diagnosis
        {{ leftOut.trials === 1 ? 'is' : 'are' }} left out. The recorded verdict counts
        {{ leftOut.trials === 1 ? 'it as a failure' : 'them as failures'
        }}<template v-if="verdictNames[leftOut.recorded]"
          >: {{ verdictNames[leftOut.recorded] }}</template
        >.
      </AppNote>
    </div>
    <div v-if="main" class="stack">
      <RateComparison
        :baseline="outcome.reference"
        :compared="outcome.config"
        :main="main"
        :labels="labels"
        :tone="verdictTones[outcome.verdict]"
      />
      <p class="muted">
        Paired permutation test on
        <TrialsLink :filters="{ ...evidence }">{{ count(main.tasks, 'main task') }}</TrialsLink>,
        Holm-corrected for {{ count(method.comparisons, 'planned comparison') }}. Interval from
        {{ method.resamples.toLocaleString('en') }} resamples of tasks and trials. Better or Worse
        needs a corrected p-value below {{ threshold }}.
      </p>
    </div>
    <p v-else class="muted">No main task had enough scored trials to compare.</p>
  </section>
</template>

<style scoped>
.failed {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
}
.verdict {
  display: grid;
  grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
  align-items: start;
  gap: 14px 28px;
}

h2 {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  font-size: 15px;
}

.figures {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 16px;
  margin: 2px 0;
  padding: 12px 0;
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
}

.wide {
  grid-column: 1 / -1;
}

dt {
  color: var(--muted);
}

dd {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
}

dd .muted {
  font-size: 13px;
  font-weight: 400;
}

.good .change {
  color: var(--good);
}

.bad .change {
  color: var(--bad);
}

.warn .change {
  color: var(--warn);
}

@media (max-width: 860px) {
  .verdict {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
