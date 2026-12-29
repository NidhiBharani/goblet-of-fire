<script setup lang="ts">
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
import { describeComparison } from '@goblet/api/plan-review';
import ComparisonAxis from '../experiments/ComparisonAxis.vue';
import { computed } from 'vue';
import type { PlanLabels } from '../experiments/plan-labels';
import {
  describeRule,
  showInterval,
  showPercent,
  showPoints,
  showChance,
  showPValue,
  verdictTones,
} from '../experiments/verdict-words';
import VerdictBadge from '../experiments/VerdictBadge.vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ConfigName from '../ui/ConfigName.vue';
import { counted } from '../ui/words';
import IntervalPlot from '../ui/charts/IntervalPlot.vue';
import EvidenceLink from './EvidenceLink.vue';
import type { Report } from './report';

/** Every planned comparison with its verdict and what it rests on, in the order of the plan. */
const props = defineProps<{ report: Report; labels: PlanLabels }>();

const { choice } = useAwaitingDiagnosis();
const revised = computed(() => {
  const { results } = props.report;
  if (results.state !== 'worked out' || !results.revised) return [];
  return (choice.value === 'left-out' ? results.revised.leftOut : results.revised.countedAsFailures)
    .comparisons;
});
const comparisons = computed(() =>
  (props.report.comparison?.comparisons ?? []).map((outcome) => {
    const main = outcome.main_tasks;
    const baselineId = outcome.reference;
    const reference = props.report.configs.find((c) => c.versionId === outcome.reference);
    const config = props.report.configs.find((c) => c.versionId === outcome.config);
    const side = (id: string | null, rate: number, trials: { failed: number; scored: number }) => ({
      id: id ?? '',
      rate: showPercent(rate),
      trials: `${String(trials.scored - trials.failed)} of ${String(trials.scored)} trials`,
    });
    return {
      ...outcome,
      title:
        props.labels.name(outcome.config) +
        ' against ' +
        props.labels.inSentence(outcome.reference),
      axis: reference && config ? describeComparison(reference, config) : undefined,
      revision: revised.value.find(
        (r) => r.reference === outcome.reference && r.config === outcome.config,
      ),
      main,
      tone: verdictTones[outcome.verdict],
      pair: { main: 'true', pair: [baselineId, outcome.config].join(','), 'counts-as': 'scored' },
      sides: main
        ? [
            side(baselineId, main.baseline_pass_rate, main.failed_trials.baseline),
            side(outcome.config, main.config_pass_rate, main.failed_trials.config),
          ]
        : [],
    };
  }),
);
</script>

<template>
  <AppCard title="Results">
    <p v-if="!report.comparison" class="muted">
      Results will appear when the experiment is complete.
    </p>
    <div v-else class="rows">
      <section
        v-for="c in comparisons"
        :key="c.pair.pair"
        class="stack"
        :class="c.tone"
        :aria-label="c.title"
      >
        <h3>{{ c.title }} <VerdictBadge :verdict="c.verdict" /></h3>
        <p v-if="revised.length" class="muted">Original figures and verdict · Score version 1</p>
        <ComparisonAxis v-if="c.axis" :comparison="c.axis" />
        <p v-if="c.revision">
          Revised accuracy <VerdictBadge :verdict="c.revision.verdict" />
          <template v-if="c.revision.main_tasks"
            >{{ showPoints(c.revision.main_tasks.points) }} points</template
          >
        </p>
        <AppNote v-for="rule in c.stopped_by" :key="JSON.stringify(rule)">
          <p>
            <b>{{ describeRule(rule, labels.inSentence) }}</b>
          </p>
          <p>{{ rule.fix }}</p>
        </AppNote>
        <template v-if="c.main">
          <dl>
            <div v-for="side in c.sides" :key="side.id">
              <dt><ConfigName :name="labels.name(side.id)" :place="labels.place(side.id)" /></dt>
              <dd>
                <b
                  ><EvidenceLink
                    :filters="{ main: 'true', config: side.id, 'counts-as': 'scored' }"
                    >{{ side.rate }}</EvidenceLink
                  ></b
                >
                <p class="muted">{{ side.trials }}, main tasks</p>
              </dd>
            </div>
            <div>
              <dt>Change</dt>
              <dd>
                <b class="change"
                  ><EvidenceLink :filters="c.pair"
                    >{{ showPoints(c.main.points) }} points</EvidenceLink
                  ></b
                >
                <p class="muted">
                  {{ showPercent(c.main.interval.level) }} interval
                  {{ showInterval(c.main.interval) }}
                </p>
              </dd>
            </div>
            <div>
              <dt>Chance if there were no effect</dt>
              <dd>
                <b
                  ><EvidenceLink :filters="c.pair">{{
                    showChance(c.main.corrected_p_value ?? c.main.p_value)
                  }}</EvidenceLink></b
                >
                <p class="muted">
                  {{ c.main.corrected_p_value === null ? 'P-value' : 'Corrected p-value' }}
                  {{ showPValue(c.main.corrected_p_value ?? c.main.p_value) }},
                  {{ counted(c.main.tasks, 'main task') }}
                </p>
              </dd>
            </div>
          </dl>
          <IntervalPlot
            :low="100 * c.main.interval.low"
            :high="100 * c.main.interval.high"
            :value="c.main.points"
            :tone="c.tone"
            :axis="{
              below: 'Worse than ' + labels.inSentence(c.reference),
              above: 'Better than ' + labels.inSentence(c.reference),
            }"
          />
        </template>
        <p v-if="c.verdict === 'inconclusive'">
          The difference could be due to chance. A verdict needs more independent main tasks.
          <template v-if="c.main && c.main.largest_hidden_gap !== null"
            >A difference of up to
            {{
              (100 * c.main.largest_hidden_gap).toLocaleString('en', { maximumFractionDigits: 1 })
            }}
            points could still be hidden.</template
          >
        </p>
      </section>
    </div>
  </AppCard>
</template>

<style scoped>
.rows > :first-child {
  padding-top: 0;
}

.rows > :last-child {
  padding-bottom: 0;
}

.rows > * {
  padding: 14px 0;
}

section {
  break-inside: avoid;
}

h3 {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
}

dl {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 0 16px;
  margin: 0;
}

/* The figures stand in one line, however long the names over them are. */
dl > div {
  display: grid;
  grid-row: span 2;
  grid-template-rows: subgrid;
  padding-bottom: 10px;
}

dt {
  align-self: end;
  color: var(--muted);
}

dd {
  margin: 0;
}

b {
  font-size: 15px;
}

.note b {
  font-size: inherit;
}

.good .change {
  color: var(--good);
}

.bad .change {
  color: var(--bad);
}
</style>
