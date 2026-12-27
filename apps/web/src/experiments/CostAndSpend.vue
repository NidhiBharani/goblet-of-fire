<script setup lang="ts">
import TrialsLink from './TrialsLink.vue';
import { spendReportSchema } from '@goblet/api/results';
import type { ConfigFigures } from '@goblet/contracts';
import { useAnswer } from '../api/use-answer';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import { displayFigure, dollars, measureLabels, type Measure } from './result-figures';

const props = defineProps<{
  address: string;
  configs: ConfigFigures[];
  nameOf: (id: string) => string;
}>();
const { data: spend, failure } = useAnswer(
  () => props.address + '/results/spend',
  spendReportSchema,
);
const columns: Measure[] = [
  'pass_rate',
  'cost_per_trial_usd',
  'cost_per_passed_task_usd',
  'median_duration_ms',
  'tokens_per_trial',
];
</script>
<template>
  <section class="card stack" aria-label="Cost and latency">
    <h2>Cost and latency</h2>
    <DataTable :min-width="800">
      <thead>
        <tr>
          <th scope="col">Config</th>
          <th v-for="key in columns" :key="key" scope="col">{{ measureLabels[key] }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in configs" :key="row.config">
          <th scope="row">{{ nameOf(row.config) }}</th>
          <td v-for="(figure, i) in columns.map((key) => displayFigure(row, key))" :key="i">
            <TrialsLink :filters="{ config: row.config, 'counts-as': 'scored' }"
              >{{ figure.text }}
              <p v-if="figure.range" class="muted" :title="figure.interval">
                {{ figure.range }}
              </p></TrialsLink
            >
          </td>
        </tr>
      </tbody>
    </DataTable>
    <p class="muted">
      Cost per trial is agent cost only. Median time excludes queue and rate-limit waits.
    </p>
  </section>
  <section class="card stack" aria-label="Estimated and actual spend">
    <h2>Estimated and actual spend</h2>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <LoadingState v-else-if="!spend" />
    <template v-else>
      <template v-if="spend.estimate">
        <p>Locked estimate · Trials × average tokens × price per million tokens</p>
        <div class="muted">
          <p v-for="row in spend.estimate.configs" :key="row.configVersionId">
            <TrialsLink :filters="{ config: row.configVersionId }"
              >{{ nameOf(row.configVersionId) }} · {{ row.formula }} =
              {{ dollars(row.costUsd) }}</TrialsLink
            >
          </p>
        </div>
      </template>
      <p v-else>No locked estimate</p>
      <DataTable :min-width="420">
        <thead>
          <tr>
            <th scope="col">Purpose</th>
            <th scope="col">Estimated</th>
            <th scope="col">Actual</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Agents</th>
            <td>
              <TrialsLink>{{ dollars(spend.agents.estimatedUsd) }}</TrialsLink>
            </td>
            <td>
              <TrialsLink>{{ dollars(spend.agents.actualUsd) }}</TrialsLink>
            </td>
          </tr>
          <tr>
            <th scope="row">Retries after platform errors</th>
            <td>{{ spend.retries.estimated }}</td>
            <td>
              <TrialsLink>{{ dollars(spend.retries.actualUsd) }}</TrialsLink>
            </td>
          </tr>
          <tr v-if="!spend.agentCostOnly">
            <th scope="row">Judge</th>
            <td>Not estimated</td>
            <td>
              <TrialsLink>{{ dollars(spend.judge.actualUsd) }}</TrialsLink>
            </td>
          </tr>
          <tr v-if="spend.failureSuggestions.actualUsd">
            <th scope="row">AI failure suggestions</th>
            <td>Not estimated</td>
            <td>
              <TrialsLink :filters="{ 'counts-as': 'failed' }">{{
                dollars(spend.failureSuggestions.actualUsd)
              }}</TrialsLink>
            </td>
          </tr>
          <tr v-for="purpose in spend.none" :key="purpose">
            <th scope="row">{{ purpose }}</th>
            <td>None</td>
            <td>None</td>
          </tr>
          <tr>
            <th scope="row">Total</th>
            <td>
              <TrialsLink>{{ dollars(spend.estimate?.costUsd ?? null) }}</TrialsLink>
            </td>
            <td>
              <TrialsLink>
                {{ dollars(spend.total.actualUsd)
                }}<span v-if="spend.total.incomplete"> · Incomplete</span>
              </TrialsLink>
            </td>
          </tr>
        </tbody>
      </DataTable>
    </template>
  </section>
</template>
