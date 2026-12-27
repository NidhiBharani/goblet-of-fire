<script setup lang="ts">
import type { RunMeasures } from '@goblet/contracts';
import { computed } from 'vue';
import type { PlanLabels } from '../experiments/plan-labels';
import { displayFigure, dollars, measureLabels, type Measure } from '../experiments/result-figures';
import { showPercent, showPoints } from '../experiments/verdict-words';
import AppCard from '../ui/AppCard.vue';
import ConfigName from '../ui/ConfigName.vue';
import DataTable from '../ui/DataTable.vue';
import ShadeCell from '../ui/charts/ShadeCell.vue';
import { configColour } from '../ui/config-colour';
import EvidenceLink from './EvidenceLink.vue';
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
const grid = computed(() => {
  const rows = byPlace(props.report.resultsByAgent, (r) => r.configVersionId).map((row) => ({
    config: row.configVersionId,
    rates: [
      {
        agent: undefined,
        rate: known(configs.value.find((c) => c.config === row.configVersionId)?.pass_rate),
      },
      ...props.report.agents.map(({ id }) => ({
        agent: id,
        rate: known(row.agents.find((a) => a.id === id)?.pass_rate),
      })),
    ],
  }));
  const baseline = rows.find((r) => r.config === props.report.setup.baselineId);
  return rows.map((row) => ({
    ...row,
    rates: row.rates.map((cell, i) => {
      const from = baseline?.rates[i]?.rate;
      return {
        ...cell,
        change:
          row === baseline || from === undefined || cell.rate === undefined
            ? undefined
            : showPoints(100 * (cell.rate - from)),
      };
    }),
  }));
});
</script>

<template>
  <template v-if="report.comparison">
    <AppCard title="Results by agent">
      <DataTable :min-width="140 + 82 * (report.agents.length + 1)">
        <thead>
          <tr>
            <th scope="col">Config</th>
            <th scope="col" class="cell">All agents</th>
            <th v-for="a in report.agents" :key="a.id" scope="col" class="cell">{{ a.name }}</th>
          </tr>
        </thead>
        <tbody class="grid">
          <tr v-for="row in grid" :key="row.config">
            <th scope="row">
              <ConfigName :name="labels.name(row.config)" :place="labels.place(row.config)" />
            </th>
            <td v-for="cell in row.rates" :key="cell.agent ?? ''">
              <ShadeCell :share="cell.rate" :colour="configColour(labels.place(row.config))">
                <b v-if="cell.rate !== undefined"
                  ><EvidenceLink
                    :filters="{ config: row.config, agent: cell.agent, 'counts-as': 'scored' }"
                    >{{ showPercent(cell.rate) }}</EvidenceLink
                  ></b
                >
                <span v-else class="muted">No pass rate</span>
                <p v-if="cell.change">{{ cell.change }}</p>
              </ShadeCell>
            </td>
          </tr>
        </tbody>
      </DataTable>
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

<style scoped>
.cell {
  padding-left: 12px;
}

.grid tr {
  border: 0;
}

.grid td {
  padding: 2px;
}
</style>
