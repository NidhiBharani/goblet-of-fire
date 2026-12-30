<script setup lang="ts">
import { spendReportSchema } from '@goblet/api/results';
import type { ConfigFigures } from '@goblet/contracts';
import { computed } from 'vue';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import ConfigName from '../ui/ConfigName.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import type { PlanLabels } from './plan-labels';
import {
  displayCostFigure,
  dollars,
  measureLabels,
  sayFormula,
  type Measure,
} from './result-figures';
import TrialsLink from './TrialsLink.vue';

const props = defineProps<{
  address: string;
  leavesOut: boolean;
  configs: ConfigFigures[];
  labels: PlanLabels;
}>();
const {
  data: spend,
  failure,
  retry,
} = useAnswer(() => props.address + '/results/spend', spendReportSchema);
const columns: Measure[] = [
  'pass_rate',
  'cost_per_trial_usd',
  'cost_per_passed_task_usd',
  'median_duration_ms',
  'tokens_per_trial',
];
/** The judge has a row of its own. */
const unused = computed(() => spend.value?.none.filter((purpose) => purpose !== 'Judge') ?? []);
const estimates = computed(
  () => spend.value?.traceEstimates?.[props.leavesOut ? 'leftOut' : 'countedAsFailures'],
);
const list = new Intl.ListFormat('en-GB');
</script>
<template>
  <AppCard title="Cost and latency">
    <DataTable :min-width="800">
      <thead>
        <tr>
          <th scope="col">Config</th>
          <th v-for="key in columns" :key="key" scope="col" class="number">
            {{ measureLabels[key] }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in configs" :key="row.config">
          <th scope="row">
            <ConfigName :name="labels.name(row.config)" :place="labels.place(row.config)" />
          </th>
          <td
            v-for="(figure, i) in columns.map((key) =>
              displayCostFigure(row, key, estimates?.[row.config]),
            )"
            :key="i"
            class="number"
          >
            <TrialsLink :filters="{ config: row.config, 'counts-as': 'scored' }">{{
              figure.text
            }}</TrialsLink>
            <p v-if="figure.range" class="muted" :title="figure.interval">{{ figure.range }}</p>
          </td>
        </tr>
      </tbody>
    </DataTable>
    <p class="muted">
      <template v-if="estimates">
        ≈ uses recorded agent calls. Cache discounts apply when reported and priced. Partial
        estimates exclude calls with missing usage. Both costs include spending on failed trials.
      </template>
      Intervals appear below measured values. Cost per trial is agent cost only. Median time
      excludes queue and rate-limit waits.
    </p>
  </AppCard>
  <AppCard title="Estimated and actual spend">
    <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
    <LoadingState v-else-if="!spend" />
    <template v-else>
      <DataTable :min-width="420">
        <thead>
          <tr>
            <th scope="col">Purpose</th>
            <th scope="col" class="number">Estimated</th>
            <th scope="col" class="number">Actual</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Agents</th>
            <td class="number">
              <TrialsLink>{{ dollars(spend.agents.estimatedUsd) }}</TrialsLink>
            </td>
            <td class="number">
              <TrialsLink>{{ dollars(spend.agents.actualUsd) }}</TrialsLink>
            </td>
          </tr>
          <tr>
            <th scope="row">Judge</th>
            <td class="number muted">
              {{
                spend.judge.estimatedUsd !== undefined
                  ? dollars(spend.judge.estimatedUsd)
                  : spend.none.includes('Judge')
                    ? 'None'
                    : 'Not estimated'
              }}
            </td>
            <td class="number">
              <template v-if="spend.none.includes('Judge')">None</template>
              <TrialsLink v-else>{{ dollars(spend.judge.actualUsd) }}</TrialsLink>
            </td>
          </tr>
          <tr>
            <th scope="row">Retries after platform errors</th>
            <td class="number muted">{{ spend.retries.estimated }}</td>
            <td class="number">
              <TrialsLink>{{ dollars(spend.retries.actualUsd) }}</TrialsLink>
            </td>
          </tr>
          <tr v-if="spend.failureSuggestions.actualUsd !== 0">
            <th scope="row">AI failure suggestions</th>
            <td class="number muted">Not estimated</td>
            <td class="number">
              <TrialsLink :filters="{ 'counts-as': 'failed' }">{{
                dollars(spend.failureSuggestions.actualUsd)
              }}</TrialsLink>
            </td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <th scope="row"><b>Total</b></th>
            <td class="number">
              <b
                ><TrialsLink>{{ dollars(spend.estimate?.costUsd ?? null) }}</TrialsLink></b
              >
            </td>
            <td class="number">
              <b
                ><TrialsLink>{{ dollars(spend.total.actualUsd) }}</TrialsLink></b
              ><span v-if="spend.total.incomplete"> · Incomplete</span>
            </td>
          </tr>
        </tfoot>
      </DataTable>
      <p v-if="unused.length" class="muted">
        Nothing was spent on {{ list.format(unused).toLowerCase().replace('api', 'API') }}.
      </p>
      <template v-if="spend.estimate">
        <h3>Locked estimate: trials × average tokens × price per million tokens</h3>
        <dl class="values">
          <template v-for="row in spend.estimate.configs" :key="row.configVersionId">
            <dt>{{ labels.name(row.configVersionId) }}</dt>
            <dd v-if="row.costUsd === null" class="muted">Model price unknown</dd>
            <dd v-else class="mono">{{ sayFormula(row.formula) }} = {{ dollars(row.costUsd) }}</dd>
          </template>
        </dl>
      </template>
      <p v-else class="muted">No locked estimate</p>
    </template>
  </AppCard>
</template>

<style scoped>
h3 {
  color: var(--muted);
  font-weight: 500;
}
</style>
