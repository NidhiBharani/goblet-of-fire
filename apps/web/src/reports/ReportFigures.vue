<script setup lang="ts">
import { computed } from 'vue';
import { inPlanOrder, type PlanLabels } from '../experiments/plan-labels';
import {
  displayFigure,
  dollars,
  measureLabels,
  summaryMeasures,
} from '../experiments/result-figures';
import AppCard from '../ui/AppCard.vue';
import ConfigName from '../ui/ConfigName.vue';
import DataTable from '../ui/DataTable.vue';
import { madeOfVersion } from '../ui/words';
import EvidenceLink from './EvidenceLink.vue';
import RateGrid from './RateGrid.vue';
import type { Report } from './report';

/** What each config cost and how it did. */
const props = defineProps<{ report: Report; labels: PlanLabels }>();
const configs = computed(() =>
  inPlanOrder(props.report.comparison?.configs ?? [], props.labels, (c) => c.config),
);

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

const grid = computed(() =>
  configs.value.map(({ config, pass_rate }) => ({
    id: config,
    name: props.labels.name(config),
    madeOf: props.report.configs
      .filter((c) => c.versionId === config)
      .map(madeOfVersion)
      .join(),
    place: props.labels.place(config),
    rate: pass_rate.state === 'known' ? pass_rate.value : undefined,
  })),
);
</script>

<template>
  <template v-if="report.comparison">
    <AppCard title="Results by config">
      <RateGrid :rows="grid">
        <template #default="{ row, text }"
          ><EvidenceLink :filters="{ config: row, 'counts-as': 'scored' }">{{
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
          <tr v-for="m in summaryMeasures" :key="m">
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
