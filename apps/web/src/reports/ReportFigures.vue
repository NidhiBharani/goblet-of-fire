<script setup lang="ts">
import type { RunMeasures } from '@goblet/contracts';
import { computed } from 'vue';
import type { PlanLabels } from '../experiments/plan-labels';
import { displayFigure, dollars, measureLabels, type Measure } from '../experiments/result-figures';
import AppCard from '../ui/AppCard.vue';
import ConfigName from '../ui/ConfigName.vue';
import DataTable from '../ui/DataTable.vue';
import { madeOfVersion } from '../ui/words';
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

/** What the experiment cost, without a line for what is not known. */
const spend = computed(() => {
  const { spend } = props.report;
  if (!spend) return undefined;
  const { total, estimate, agents, judge, retries, none } = spend;
  const against = estimate?.costUsd ?? null;
  if (total.actualUsd !== null) {
    const parts = [
      `Agents ${dollars(agents.actualUsd)}`,
      none.includes('Judge') ? 'no judge' : `judge ${dollars(judge.actualUsd)}`,
      `retries ${dollars(retries.actualUsd)}`,
    ];
    const estimated = against === null ? 'not estimated' : `against ${dollars(against)} estimated`;
    return `Experiment spend: ${dollars(total.actualUsd)}, ${estimated}. ${parts.join(', ')}.`;
  }
  const known = [
    ['Agents', agents],
    ['Judge', judge],
    ['Retries', retries],
  ] as const;
  return [
    'Experiment spend is unknown, because some model calls have no known price.',
    ...known.flatMap(([name, { actualUsd }]) =>
      actualUsd ? `${name}: ${dollars(actualUsd)}.` : [],
    ),
    ...(against === null ? [] : [`Estimate: ${dollars(against)}.`]),
  ].join(' ');
});

type Rate = RunMeasures['pass_rate'] | undefined;
const known = (rate: Rate) => (rate?.state === 'known' ? rate.value : undefined);
const grid = computed(() =>
  byPlace(props.report.resultsByAgent, (r) => r.configVersionId).map((row) => ({
    id: row.configVersionId,
    name: props.labels.name(row.configVersionId),
    madeOf: props.report.configs
      .filter((c) => c.versionId === row.configVersionId)
      .map(madeOfVersion)
      .join(),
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
    <AppCard :title="report.agents.length ? 'Results by agent' : 'Results by config'">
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
      <p class="muted">Second line: the interval.</p>
      <p v-if="spend" class="muted">{{ spend }}</p>
    </AppCard>
  </template>
</template>
