<script setup lang="ts">
import TrialsLink from './TrialsLink.vue';
import { exploratoryResultsSchema, type ExploratoryPair } from '@goblet/api/results';
import { computed } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import { useAwaitingDiagnosis } from './awaiting-diagnosis';
import AwaitingDiagnosisFilter from './AwaitingDiagnosisFilter.vue';
import ComparisonAxis from './ComparisonAxis.vue';
import TaskChanges from './TaskChanges.vue';
import { showPercent, showPoints } from './verdict-words';

const props = defineProps<{
  address: string;
  projectId: string;
  pair: ExploratoryPair;
  nameOf: (id: string) => string;
}>();
const route = useRoute();
const { data, failure } = useAnswer(
  () => props.address + '/results/exploratory?' + new URLSearchParams(props.pair).toString(),
  exploratoryResultsSchema,
);
const { choice } = useAwaitingDiagnosis();
const leavesOut = computed(
  () => choice.value === 'left-out' && (data.value?.awaitingDiagnosis ?? 0) > 0,
);
const outcome = computed(
  () => (leavesOut.value ? data.value?.leftOut : data.value?.countedAsFailures)?.comparisons[0],
);
const pairFilter = computed(() => [props.pair.baselineId, props.pair.configVersionId].join(','));
const main = computed(() => outcome.value?.main_tasks);
</script>
<template>
  <RouterLink
    class="link"
    :to="{ query: { ...route.query, fromConfig: undefined, toConfig: undefined, task: undefined } }"
    >Back to planned comparisons</RouterLink
  >
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!data || !outcome" />
  <template v-else>
    <AwaitingDiagnosisFilter link-trials :count="data.awaitingDiagnosis" />
    <section class="card stack" aria-label="Exploratory comparison">
      <h2>Exploratory · {{ nameOf(outcome.config) }} against {{ nameOf(data.baselineId) }}</h2>
      <p>This pair was not planned and carries no verdict.</p>
      <ComparisonAxis :comparison="data.comparison" />
      <dl v-if="main" class="values">
        <dt>Main tasks</dt>
        <dd>
          <TrialsLink :filters="{ pair: pairFilter, main: 'true', 'counts-as': 'scored' }">{{
            main.tasks
          }}</TrialsLink>
        </dd>
        <dt>{{ nameOf(data.baselineId) }}</dt>
        <dd>
          <TrialsLink :filters="{ config: data.baselineId, main: 'true', 'counts-as': 'scored' }">{{
            showPercent(main.baseline_pass_rate)
          }}</TrialsLink>
        </dd>
        <dt>{{ nameOf(outcome.config) }}</dt>
        <dd>
          <TrialsLink :filters="{ config: outcome.config, main: 'true', 'counts-as': 'scored' }">{{
            showPercent(main.config_pass_rate)
          }}</TrialsLink>
        </dd>
        <dt>Change</dt>
        <dd>
          <TrialsLink :filters="{ pair: pairFilter, main: 'true', 'counts-as': 'scored' }"
            >{{ showPoints(main.points) }} points</TrialsLink
          >
        </dd>
        <dt>
          <TrialsLink :filters="{ pair: pairFilter, main: 'true', 'counts-as': 'scored' }"
            >{{ showPercent(main.interval.level) }} interval</TrialsLink
          >
        </dt>
        <dd>
          <TrialsLink :filters="{ pair: pairFilter, main: 'true', 'counts-as': 'scored' }"
            >{{ showPoints(100 * main.interval.low) }} to
            {{ showPoints(100 * main.interval.high) }} points</TrialsLink
          >
        </dd>
      </dl>
      <p v-else>No main task had enough scored trials to compare.</p>
    </section>
    <TaskChanges
      :project-id="projectId"
      :address="address"
      :baseline="data.baselineId"
      :outcome="outcome"
      :name-of="nameOf"
      :leaves-out="leavesOut"
    />
  </template>
</template>
