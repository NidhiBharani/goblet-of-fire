<script setup lang="ts">
import { experimentSchema } from '@goblet/api/experiment';
import { resultsSchema } from '@goblet/api/results';
import { computed, ref } from 'vue';
import ErrorNote from '../access/ErrorNote.vue';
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

const chosen = ref<string>();
const outcome = computed(
  () =>
    shown.value?.comparisons.find(({ config }) => config === chosen.value) ??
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
      <div class="comparisons" role="group" aria-label="Compared config">
        <button
          v-for="one in shown.comparisons"
          :key="one.config"
          type="button"
          :aria-pressed="one === outcome"
          @click="chosen = one.config"
        >
          <b>{{ nameOf(one.config) }}</b>
          <VerdictBadge :verdict="one.verdict" />
          <span v-if="one.main_tasks" class="change">
            <b>{{ showPoints(one.main_tasks.points) }}</b>
            <span class="muted"> points</span>
          </span>
        </button>
      </div>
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
        />
      </div>
    </template>
  </template>
</template>

<style scoped>
.comparisons {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 8px;
}

button {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  min-height: 40px;
  padding: 4px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  text-align: left;
  cursor: pointer;
}

button[aria-pressed='true'] {
  border-color: var(--accent);
  background: var(--accent-bg);
}

button > b {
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

@media (max-width: 860px) {
  button {
    min-height: 44px;
  }
}
</style>
