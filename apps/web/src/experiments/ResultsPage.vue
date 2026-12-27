<script setup lang="ts">
import { experimentSchema } from '@goblet/api/experiment';
import { resultsSchema, exploratoryPairSchema } from '@goblet/api/results';
import { taskVersionListSchema } from '@goblet/api/task';
import { computed, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import ComparisonAxis from './ComparisonAxis.vue';
import ExploratoryComparison from './ExploratoryComparison.vue';
import CostAndSpend from './CostAndSpend.vue';
import GroupResults from './GroupResults.vue';
import TaskChanges from './TaskChanges.vue';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ConfigName from '../ui/ConfigName.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import ListDetail from '../ui/ListDetail.vue';
import LoadingState from '../ui/LoadingState.vue';
import { labelPlan } from './plan-labels';
import { showMoment } from './show-moment';
import AnalysisConditions from './AnalysisConditions.vue';
import { useAwaitingDiagnosis } from './awaiting-diagnosis';
import AwaitingDiagnosisFilter from './AwaitingDiagnosisFilter.vue';
import ExperimentHead from './ExperimentHead.vue';
import { showInterval, showPercent, showPoints } from './verdict-words';
import VerdictBadge from './VerdictBadge.vue';
import VerdictCard from './VerdictCard.vue';

const props = defineProps<{ projectId: string; experimentId: string }>();
const address = () => `/projects/${props.projectId}/experiments/${props.experimentId}`;
const { data: experiment, failure, readAgain } = useAnswer(address, experimentSchema);
/** Until there is a verdict, the page looks for it by itself. */
const LOOK_AGAIN_MS = 5_000;
const { data: results, failure: noResults } = useAnswer(
  () => `${address()}/results`,
  resultsSchema,
  (answer) => (answer && answer.state !== 'worked out' ? LOOK_AGAIN_MS : false),
);
const { data: taskVersions } = useAnswer(
  () => `/projects/${props.projectId}/task-versions`,
  taskVersionListSchema,
);
const { choice, query } = useAwaitingDiagnosis();

// The state of the experiment above and its results change together.
watch(
  () => results.value?.state,
  (_, before) => {
    if (before) void readAgain();
  },
);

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

const axis = computed(() =>
  experiment.value?.review.comparisons.find((c) => c.configVersionId === outcome.value?.config),
);
const pair = computed(() => {
  const parsed = exploratoryPairSchema.safeParse({
    baselineId: route.query.fromConfig,
    configVersionId: route.query.toConfig,
  });
  return parsed.success ? parsed.data : undefined;
});
const first = ref<string>();
const second = ref<string>();
const fromConfig = computed(
  () => first.value ?? experiment.value?.plan.compared[0]?.configVersionId,
);
const toConfig = computed(
  () => second.value ?? experiment.value?.plan.compared[1]?.configVersionId,
);
function selectedConfig(event: Event) {
  return event.target instanceof HTMLSelectElement ? event.target.value : undefined;
}
function explore() {
  void router.push({
    query: {
      ...route.query,
      fromConfig: fromConfig.value,
      toConfig: toConfig.value,
      task: undefined,
      others: undefined,
    },
  });
}
const labels = computed(() => experiment.value && labelPlan(experiment.value.plan));
/** Once a later score or diagnosis changed the result, both are told: nothing recorded is altered. */
const revised = computed(() => {
  const newer = workedOut.value?.revised;
  const form = leavesOut.value ? newer?.leftOut : newer?.countedAsFailures;
  const now = form?.comparisons.find(({ config }) => config === outcome.value?.config);
  return newer && now ? { why: newer.why, at: newer.at, now } : undefined;
});
const limitations = computed(() => [
  ...new Set([
    ...(experiment.value?.review.limitations ?? []),
    ...(workedOut.value?.limitations ?? []),
  ]),
]);
/** What the official figures rest on. */
const score = computed(() => {
  const { scoreVersion = 1, taskSetName, taskSetNumber, excluded = [] } = workedOut.value ?? {};
  return {
    version: scoreVersion,
    taskSet: taskSetNumber
      ? `${taskSetName ?? 'Task set'}, version ${String(taskSetNumber)}`
      : null,
    leftOut: excluded.map(({ taskId, reason }) => ({
      name: taskVersions.value?.find((task) => task.taskId === taskId)?.name ?? 'Task',
      reason,
    })),
  };
});
const scored = computed(() => {
  const trials = experiment.value?.lock?.trials;
  if (!trials) return undefined;
  const all = Object.values(trials).reduce((total, count) => total + count, 0);
  return `${trials.finished.toLocaleString('en')} of ${all.toLocaleString('en')} trials scored`;
});
</script>

<template>
  <ErrorNote v-if="failure ?? noResults">{{ failure ?? noResults }}</ErrorNote>
  <LoadingState v-else-if="!results || !experiment" />
  <template v-if="experiment && labels">
    <ExperimentHead :project-id="projectId" :experiment="experiment">
      <span v-if="scored" class="muted">{{ scored }}</span>
    </ExperimentHead>
    <AppNote v-if="results?.state === 'trials not ended'" locked>
      Results are shown once every trial has ended.
      <template #actions>
        <RouterLink
          class="link"
          :to="{ name: 'experiment-run', params: { projectId, experimentId }, query }"
          >Run progress</RouterLink
        >
      </template>
    </AppNote>
    <AppNote v-else-if="results?.state === 'being worked out'">
      Every trial has ended. The verdict is being worked out.
    </AppNote>
    <ExploratoryComparison
      v-else-if="experiment.state === 'completed' && pair"
      :pair="pair"
      :project-id="projectId"
      :address="address()"
      :labels="labels"
    />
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
          ><b class="label"
            ><ConfigName :name="labels.name(one.config)" :place="labels.place(one.config)"
          /></b>
          <VerdictBadge :verdict="one.verdict" />
          <span v-if="one.main_tasks" class="change">
            <b>{{ showPoints(one.main_tasks.points) }}</b>
            <span class="muted"> points</span>
          </span>
        </template>
        <AppNote v-if="revised" tone="warn">
          <p class="revised">
            <b>Revised{{ revised.at ? ' ' + showMoment(revised.at) : '' }}</b>
            <VerdictBadge :verdict="revised.now.verdict" />
            <span v-if="revised.now.main_tasks">
              {{ showPoints(revised.now.main_tasks.points) }} points,
              {{ showPercent(revised.now.main_tasks.interval.level) }} interval
              {{ showInterval(revised.now.main_tasks.interval) }}
            </span>
          </p>
          <p>Reason: {{ revised.why }}</p>
          <p class="muted">The figures below are as first recorded.</p>
        </AppNote>
        <VerdictCard
          v-if="experiment.plan.baselineId"
          :baseline="experiment.plan.baselineId"
          :outcome="outcome"
          :method="shown.method"
          :labels="labels"
          :confidence-level="experiment.plan.analysis.confidenceLevel"
          :minimum-difference="experiment.plan.analysis.minimumDifference"
          :left-out="leftOut"
          ><ComparisonAxis v-if="axis" :comparison="axis"
        /></VerdictCard>
      </ListDetail>
      <AnalysisConditions
        :limitations="limitations"
        :overrides="experiment.review.overrides"
        :reviews="workedOut.reviews"
        :score="score"
      />
      <GroupResults
        :project-id="projectId"
        :plan="experiment.plan"
        :groups="experiment.lock?.groups ?? []"
        :result="shown"
        :labels="labels"
      />
      <TaskChanges
        v-if="experiment.state === 'completed' && experiment.plan.baselineId"
        :address="address()"
        :project-id="projectId"
        :baseline="experiment.plan.baselineId"
        :outcome="outcome"
        :labels="labels"
        :leaves-out="leavesOut"
      />
      <CostAndSpend :address="address()" :configs="shown.configs" :labels="labels" />
      <AppCard
        v-if="experiment.state === 'completed' && experiment.plan.compared.length > 1"
        title="Compare other configs"
      >
        <form class="toolbar" @submit.prevent="explore">
          <FormField v-slot="{ field }" label="Baseline">
            <select v-bind="field" :value="fromConfig" @change="first = selectedConfig($event)">
              <option
                v-for="c in experiment.plan.compared"
                :key="c.configVersionId"
                :value="c.configVersionId"
              >
                {{ c.label }}
              </option>
            </select>
          </FormField>
          <FormField v-slot="{ field }" label="Compared config">
            <select v-bind="field" :value="toConfig" @change="second = selectedConfig($event)">
              <option
                v-for="c in experiment.plan.compared"
                :key="c.configVersionId"
                :value="c.configVersionId"
              >
                {{ c.label }}
              </option>
            </select>
          </FormField>
          <button class="button" type="submit" :disabled="fromConfig === toConfig">
            Exploratory comparison
          </button>
        </form>
        <p class="muted">A pair that was not planned carries no verdict.</p>
      </AppCard>
    </template>
  </template>
</template>

<style scoped>
.revised {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 8px;
  margin-bottom: 2px;
}

.label {
  min-width: 0;
  overflow-wrap: anywhere;
}

.change {
  margin-left: auto;
  white-space: nowrap;
}

.change b {
  font-size: 15px;
}
</style>
