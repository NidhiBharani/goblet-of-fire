<script setup lang="ts">
import { exploratoryResultsSchema, type ExploratoryPair } from '@goblet/api/results';
import { computed } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import { useAwaitingDiagnosis } from './awaiting-diagnosis';
import AwaitingDiagnosisFilter from './AwaitingDiagnosisFilter.vue';
import ComparisonAxis from './ComparisonAxis.vue';
import type { PlanLabels } from './plan-labels';
import RateComparison from './RateComparison.vue';
import TaskChanges from './TaskChanges.vue';
import TrialsLink from './TrialsLink.vue';
import { showInterval, showPercent, showPoints } from './verdict-words';

const props = defineProps<{
  address: string;
  projectId: string;
  pair: ExploratoryPair;
  labels: PlanLabels;
}>();
const route = useRoute();
const { data, failure, retry } = useAnswer(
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
const evidence = computed(() => ({
  pair: [props.pair.baselineId, props.pair.configVersionId].join(','),
  main: 'true',
  'counts-as': 'scored',
}));
const main = computed(() => outcome.value?.main_tasks);
</script>
<template>
  <RouterLink
    class="link"
    :to="{ query: { ...route.query, fromConfig: undefined, toConfig: undefined, task: undefined } }"
    >Back to planned comparisons</RouterLink
  >
  <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!data || !outcome" />
  <template v-else>
    <AwaitingDiagnosisFilter link-trials :count="data.awaitingDiagnosis" />
    <section class="card pair" aria-label="Exploratory comparison">
      <div class="stack">
        <h2>
          Exploratory · {{ labels.name(outcome.config) }} against {{ labels.name(data.baselineId) }}
        </h2>
        <p>This pair was not planned and carries no verdict.</p>
        <dl v-if="main" class="values">
          <dt>Change</dt>
          <dd>
            <b
              ><TrialsLink :filters="evidence">{{ showPoints(main.points) }} points</TrialsLink></b
            >
          </dd>
          <dt>{{ showPercent(main.interval.level) }} interval</dt>
          <dd>
            <TrialsLink :filters="evidence">{{ showInterval(main.interval) }}</TrialsLink>
          </dd>
          <dt>Main tasks</dt>
          <dd>
            <TrialsLink :filters="evidence">{{ main.tasks }}</TrialsLink>
          </dd>
        </dl>
        <p v-else>No main task had enough scored trials to compare.</p>
        <ComparisonAxis :comparison="data.comparison" />
      </div>
      <RateComparison
        v-if="main"
        :baseline="data.baselineId"
        :compared="outcome.config"
        :main="main"
        :labels="labels"
      />
    </section>
    <TaskChanges
      exploratory
      :project-id="projectId"
      :address="address"
      :baseline="data.baselineId"
      :outcome="outcome"
      :labels="labels"
      :leaves-out="leavesOut"
    />
  </template>
</template>

<style scoped>
.pair {
  display: grid;
  grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
  align-items: start;
  gap: 14px 28px;
}

.values {
  --label-width: 130px;
}

h2 {
  font-size: 15px;
}

.link {
  align-self: flex-start;
}

@media (max-width: 860px) {
  .pair {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
