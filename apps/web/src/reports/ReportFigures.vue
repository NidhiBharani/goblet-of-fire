<script setup lang="ts">
import type { RunMeasures } from '@goblet/contracts';
import { computed } from 'vue';
import type { PlanLabels } from '../experiments/plan-labels';
import { displayFigure, dollars, measureLabels, type Measure } from '../experiments/result-figures';
import AppCard from '../ui/AppCard.vue';
import ConfigName from '../ui/ConfigName.vue';
import DataTable from '../ui/DataTable.vue';
import EvidenceLink from './EvidenceLink.vue';
import RateGrid from './RateGrid.vue';
import type { Report } from './report';

/** What each config cost and how it did with each agent. */
const props = defineProps<{ report: Report; labels: PlanLabels }>();
const measures: Measure[] = [
  'pass_rate',
  'cost_per_trial_usd',
  'cost_per_passed_task_usd',
  'median_duration_ms',
  'tokens_per_trial',
];
const byPlace = <T,>(rows: T[], id: (row: T) => string) =>
  rows.toSorted((a, b) => props.labels.place(id(a)) - props.labels.place(id(b)));
const configs = computed(() => byPlace(props.report.comparison?.configs ?? [], (c) => c.config));

type Rate = RunMeasures['pass_rate'] | undefined;
const known = (rate: Rate) => (rate?.state === 'known' ? rate.value : undefined);
const grid = computed(() =>
  byPlace(props.report.resultsByAgent, (r) => r.configVersionId).map((row) => ({
    id: row.configVersionId,
    name: props.labels.name(row.configVersionId),
    place: props.labels.place(row.configVersionId),
    rates: [
      known(configs.value.find((c) => c.config === row.configVersionId)?.pass_rate),
      ...props.report.agents.map(({ id }) => known(row.agents.find((a) => a.id === id)?.pass_rate)),
    ],
  })),
);
</script>

<template>
  <template v-if="report.comparison">
    <AppCard title="Results by agent">
      <RateGrid :rows="grid" :columns="report.agents">
        <template #default="{ row, column, text }"
          ><EvidenceLink :filters="{ config: row, agent: column, 'counts-as': 'scored' }">{{
            text
          }}</EvidenceLink></template
        >
      </RateGrid>
      <p class="muted">Pass rate on all tasks. Second line: change from the baseline, in points.</p>
    </AppCard>
    <AppCard title="Cost and latency">
      <DataTable :min-width="180 + 120 * configs.length">
        <thead>
          <tr>
            <th scope="col">Measure</th>
            <th v-for="c in configs" :key="c.config" scope="col" class="number">
              <ConfigName :name="labels.name(c.config)" :place="labels.place(c.config)" />
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="m in measures" :key="m">
            <th scope="row">{{ measureLabels[m] }}</th>
            <td
              v-for="{ config, figure } in configs.map((c) => ({
                config: c.config,
                figure: displayFigure(c, m),
              }))"
              :key="config"
              class="number"
            >
              <EvidenceLink :filters="{ config, 'counts-as': 'scored' }">{{
                figure.text
              }}</EvidenceLink>
              <p v-if="figure.range" class="muted" :title="figure.interval">{{ figure.range }}</p>
            </td>
          </tr>
        </tbody>
      </DataTable>
      <p v-if="report.spend" class="muted">
        Second line: the interval. Experiment spend: {{ dollars(report.spend.total.actualUsd)
        }}{{ report.spend.total.incomplete ? ' (incomplete)' : '' }}, against
        {{ dollars(report.spend.estimate?.costUsd ?? null) }} estimated. Agents
        {{ dollars(report.spend.agents.actualUsd) }}, judge
        {{ report.spend.none.includes('Judge') ? 'none' : dollars(report.spend.judge.actualUsd) }},
        retries {{ dollars(report.spend.retries.actualUsd) }}.
      </p>
    </AppCard>
  </template>
</template>
