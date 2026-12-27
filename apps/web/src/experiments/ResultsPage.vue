<script setup lang="ts">
import TrialsLink from './TrialsLink.vue';
import { taskVersionListSchema } from '@goblet/api/task';
import ListDetail from '../ui/ListDetail.vue';
import LoadingState from '../ui/LoadingState.vue';
import { experimentSchema } from '@goblet/api/experiment';
import { resultsSchema, exploratoryPairSchema } from '@goblet/api/results';
import { computed, ref, provide } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ComparisonAxis from './ComparisonAxis.vue';
import ExploratoryComparison from './ExploratoryComparison.vue';
import CostAndSpend from './CostAndSpend.vue';
import GroupResults from './GroupResults.vue';
import TaskChanges from './TaskChanges.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';
import AnalysisConditions from './AnalysisConditions.vue';
import { useAwaitingDiagnosis } from './awaiting-diagnosis';
import AwaitingDiagnosisFilter from './AwaitingDiagnosisFilter.vue';
import ExperimentHead from './ExperimentHead.vue';
import { showMoment } from './show-moment';
import { showPoints } from './verdict-words';
import VerdictBadge from './VerdictBadge.vue';
import VerdictCard from './VerdictCard.vue';

const props = defineProps<{ projectId: string; experimentId: string }>();
const address = () => `/projects/${props.projectId}/experiments/${props.experimentId}`;
const { data: taskVersions } = useAnswer(
  () => '/projects/' + props.projectId + '/task-versions',
  taskVersionListSchema,
);
const { data: experiment, failure } = useAnswer(address, experimentSchema);
const { data: results, failure: noResults } = useAnswer(
  () => `${address()}/results`,
  resultsSchema,
);
const { choice } = useAwaitingDiagnosis();

const workedOut = computed(() =>
  results.value?.state === 'worked out' ? results.value : undefined,
);
const current = computed(() => workedOut.value?.revised ?? workedOut.value);
/** With no trial awaiting diagnosis there is nothing to leave out. */
const leavesOut = computed(
  () => choice.value === 'left-out' && (current.value?.awaitingDiagnosis ?? 0) > 0,
);
const shown = computed(() =>
  leavesOut.value ? current.value?.leftOut : current.value?.countedAsFailures,
);

const route = useRoute();
const router = useRouter();
const outcome = computed(
  () =>
    shown.value?.comparisons.find(({ config }) => config === route.query.config) ??
    shown.value?.comparisons[0],
);
const recorded = computed(() => {
  const result = workedOut.value;
  if (!result) return [];
  const versions = [{ number: 1, forms: result }];
  if (result.recordedAtScore && result.scoreVersion)
    versions.push({ number: result.scoreVersion, forms: { ...result, ...result.recordedAtScore } });
  return versions.flatMap(({ number, forms }) => {
    const comparison = forms.countedAsFailures.comparisons.find(
      (c) => c.config === outcome.value?.config,
    );
    return comparison ? [{ number, comparison }] : [];
  });
});
const leftOut = computed(() => {
  const recorded = current.value?.countedAsFailures.comparisons.find(
    ({ config }) => config === outcome.value?.config,
  );
  return leavesOut.value && current.value && recorded
    ? { trials: current.value.awaitingDiagnosis, recorded: recorded.verdict }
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
provide(
  'comparisonScore',
  computed(() => (pair.value ? undefined : String(workedOut.value?.scoreVersion ?? 1))),
);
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
    <ExploratoryComparison
      v-else-if="experiment.state === 'completed' && pair"
      :pair="pair"
      :project-id="projectId"
      :address="address()"
      :name-of="nameOf"
    />
    <template v-else-if="workedOut && shown && outcome">
      <AwaitingDiagnosisFilter :count="current?.awaitingDiagnosis ?? 0" link-trials />
      <section v-if="workedOut.revised" class="card stack" aria-label="Revised results">
        <h2>Revised results · {{ nameOf(outcome.config) }}</h2>
        <p>
          {{ workedOut.revised.why }} ·
          {{ workedOut.revised.at ? showMoment(workedOut.revised.at) : 'Time not recorded' }}
        </p>
        <div class="page-actions">
          <div v-for="{ number, comparison } in recorded" :key="number" class="stack">
            <b>Recorded verdict · Score version {{ number }}</b>
            <VerdictBadge :verdict="comparison.verdict" />
            <TrialsLink
              :filters="{
                scoring: 'recorded',
                scoreVersion: String(number),
                pair: [experiment.plan.baselineId, comparison.config].join(','),
                main: 'true',
                'awaiting-diagnosis': undefined,
              }"
            >
              {{
                comparison.main_tasks
                  ? showPoints(comparison.main_tasks.points) + ' points · '
                  : ''
              }}Recorded trials
            </TrialsLink>
          </div>
          <div class="stack">
            <b>Revised · Score version {{ workedOut.scoreVersion ?? 1 }}</b>
            <VerdictBadge :verdict="outcome.verdict" />
            <TrialsLink
              :filters="{
                scoring: 'current',
                pair: [experiment.plan.baselineId, outcome.config].join(','),
                main: 'true',
              }"
            >
              {{
                outcome.main_tasks ? showPoints(outcome.main_tasks.points) + ' points · ' : ''
              }}Revised trials
            </TrialsLink>
          </div>
        </div>
        <p class="muted">Recorded verdicts count trials awaiting diagnosis as failures.</p>
      </section>
      <section class="card stack">
        <strong>Official score version {{ workedOut.scoreVersion ?? 1 }}</strong>
        <p v-if="workedOut.taskSetNumber">
          {{ workedOut.taskSetName }} · Task set version {{ workedOut.taskSetNumber }}
        </p>
        <p v-for="e in workedOut.excluded" :key="e.taskId">
          Left out · {{ taskVersions?.find((t) => t.taskId === e.taskId)?.name ?? e.taskId }} ·
          {{ e.reason }}
        </p>
      </section>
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
            :baseline="experiment.plan.baselineId ?? ''"
            :label="nameOf(outcome.config)"
            :outcome="outcome"
            :method="shown.method"
            :name-of="nameOf"
            :minimum-difference="experiment.plan.analysis.minimumDifference"
            :left-out="leftOut"
            ><ComparisonAxis v-if="axis" :comparison="axis"
          /></VerdictCard>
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
      <form
        v-if="experiment.state === 'completed' && experiment.plan.compared.length > 1"
        class="card pairs"
        @submit.prevent="explore"
      >
        <h2>Compare other configs</h2>
        <label
          >Baseline
          <select :value="fromConfig" @change="first = selectedConfig($event)">
            <option
              v-for="c in experiment.plan.compared"
              :key="c.configVersionId"
              :value="c.configVersionId"
            >
              {{ c.label }}
            </option>
          </select></label
        >
        <label
          >Compared config
          <select :value="toConfig" @change="second = selectedConfig($event)">
            <option
              v-for="c in experiment.plan.compared"
              :key="c.configVersionId"
              :value="c.configVersionId"
            >
              {{ c.label }}
            </option>
          </select></label
        >
        <button class="button" :disabled="fromConfig === toConfig">Exploratory comparison</button>
      </form>
    </template>
  </template>
</template>

<style scoped>
.pairs {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px 16px;
}
.pairs h2 {
  margin-right: auto;
}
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
