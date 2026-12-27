<script setup lang="ts">
import ListDetail from '../ui/ListDetail.vue';
import LoadingState from '../ui/LoadingState.vue';
import { experimentSchema } from '@goblet/api/experiment';
import { resultsSchema } from '@goblet/api/results';
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import CostAndSpend from './CostAndSpend.vue';
import GroupResults from './GroupResults.vue';
import TaskChanges from './TaskChanges.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';
import AnalysisConditions from './AnalysisConditions.vue';
import { useAwaitingDiagnosis } from './awaiting-diagnosis';
import AwaitingDiagnosisFilter from './AwaitingDiagnosisFilter.vue';
import ExperimentHead from './ExperimentHead.vue';
import { showPoints } from './verdict-words';
import VerdictBadge from './VerdictBadge.vue';
import VerdictCard from './VerdictCard.vue';

const props = defineProps<{ projectId: string; experimentId: string }>();
const address = () => `/projects/${props.projectId}/experiments/${props.experimentId}`;
const { data: experiment, failure } = useAnswer(address, experimentSchema);
const { data: results, failure: noResults } = useAnswer(
  () => `${address()}/results`,
  resultsSchema,
);
const { choice } = useAwaitingDiagnosis();

const workedOut = computed(() =>
  results.value?.state === 'worked out' ? results.value : undefined,
);
/** With no trial awaiting diagnosis there is nothing to leave out. */
const leavesOut = computed(
  () => choice.value === 'left-out' && (workedOut.value?.awaitingDiagnosis ?? 0) > 0,
);
const shown = computed(() =>
  leavesOut.value ? workedOut.value?.leftOut : workedOut.value?.countedAsFailures,
);

const route = useRoute();
const router = useRouter();
const outcome = computed(
  () =>
    shown.value?.comparisons.find(({ config }) => config === route.query.config) ??
    shown.value?.comparisons[0],
);
const leftOut = computed(() => {
  const recorded = workedOut.value?.countedAsFailures.comparisons.find(
    ({ config }) => config === outcome.value?.config,
  );
  return leavesOut.value && workedOut.value && recorded
    ? { trials: workedOut.value.awaitingDiagnosis, recorded: recorded.verdict }
    : undefined;
});

/** The label the plan gives a config. */
function nameOf(config: string): string {
  const plan = experiment.value?.plan;
  if (config === plan?.baselineId) return 'the baseline';
  return plan?.compared.find(({ configVersionId }) => configVersionId === config)?.label ?? config;
}
</script>

<template>
  <ErrorNote v-if="failure ?? noResults">{{ failure ?? noResults }}</ErrorNote>
  <LoadingState v-else-if="!results" />
  <template v-if="experiment">
    <ExperimentHead :project-id="projectId" :experiment="experiment" />
    <p v-if="results?.state === 'trials not ended'" class="card">
      Results are shown once every trial has ended.
    </p>
    <p v-else-if="results?.state === 'being worked out'" class="card">
      Every trial has ended. The verdict is being worked out.
    </p>
    <template v-else-if="workedOut && shown && outcome">
      <AwaitingDiagnosisFilter :count="workedOut.awaitingDiagnosis" />
      <ListDetail
        label="Compared config"
        :items="shown.comparisons"
        :selected="outcome"
        :item-key="(item) => item.config"
        @choose="
          router.replace({ query: { ...route.query, config: $event.config, task: undefined } })
        "
      >
        <template #item="{ item: one }"
          ><b class="name">{{ nameOf(one.config) }}</b>
          <VerdictBadge :verdict="one.verdict" />
          <span v-if="one.main_tasks" class="change">
            <b>{{ showPoints(one.main_tasks.points) }}</b>
            <span class="muted"> points</span>
          </span>
        </template>
        <div class="columns">
          <VerdictCard
            :label="nameOf(outcome.config)"
            :outcome="outcome"
            :method="shown.method"
            :name-of="nameOf"
            :minimum-difference="experiment.plan.analysis.minimumDifference"
            :left-out="leftOut"
          />
          <AnalysisConditions
            :limitations="experiment.review.limitations"
            :overrides="experiment.review.overrides"
          /></div
      ></ListDetail>
      <GroupResults
        :project-id="projectId"
        :plan="experiment.plan"
        :result="shown"
        :name-of="nameOf"
      />
      <TaskChanges
        v-if="experiment.state === 'completed' && experiment.plan.baselineId"
        :address="address()"
        :project-id="projectId"
        :baseline="experiment.plan.baselineId"
        :outcome="outcome"
        :name-of="nameOf"
        :leaves-out="leavesOut"
      />
      <CostAndSpend :address="address()" :configs="shown.configs" :name-of="nameOf" />
    </template>
  </template>
</template>

<style scoped>
.name {
  min-width: 0;
  overflow-wrap: anywhere;
}

b {
  font-weight: 600;
}

.change {
  margin-left: auto;
  white-space: nowrap;
}
</style>
