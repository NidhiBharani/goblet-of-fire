<script setup lang="ts">
import type { ComparisonOutcome } from '@goblet/contracts';
import { experimentSchema } from '@goblet/api/experiment';
import { resultsSchema, exploratoryPairSchema } from '@goblet/api/results';
import { taskVersionListSchema } from '@goblet/api/task';
import { computed, provide, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import ComparisonAxis from './ComparisonAxis.vue';
import ExploratoryComparison from './ExploratoryComparison.vue';
import CostAndSpend from './CostAndSpend.vue';
import GroupResults from './GroupResults.vue';
import LowSignalTasks from './LowSignalTasks.vue';
import TaskChanges from './TaskChanges.vue';
import TrialsLink from './TrialsLink.vue';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import ExportLinks from '../reports/ExportLinks.vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ConfigName from '../ui/ConfigName.vue';
import DataTable from '../ui/DataTable.vue';
import ExperimentFailure from './ExperimentFailure.vue';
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
import PlanFollowUp from './PlanFollowUp.vue';
import VerdictCard from './VerdictCard.vue';

const props = defineProps<{ projectId: string; experimentId: string }>();
const address = () => `/projects/${props.projectId}/experiments/${props.experimentId}`;
const { data: experiment, failure, retry, readAgain } = useAnswer(address, experimentSchema);
/** Until there is a verdict, the page looks for it by itself. */
const LOOK_AGAIN_MS = 5_000;
const {
  data: results,
  failure: noResults,
  retry: retryResults,
} = useAnswer(
  () => `${address()}/results`,
  resultsSchema,
  (answer) => (answer && answer.state !== 'worked out' ? LOOK_AGAIN_MS : false),
);
const { data: taskVersions } = useAnswer(
  () => `/projects/${props.projectId}/task-versions`,
  taskVersionListSchema,
);
const session = useSession();
const { choice, query } = useAwaitingDiagnosis();

// Results are worked out once the experiment has ended, so one still going was read too early.
watch(
  () =>
    results.value !== undefined &&
    results.value.state !== 'trials not ended' &&
    experiment.value !== undefined &&
    !['completed', 'cancelled'].includes(experiment.value.state),
  (outdated) => {
    if (outdated) void readAgain();
  },
  { immediate: true },
);

const workedOut = computed(() =>
  results.value?.state === 'worked out' ? results.value : undefined,
);
/** After a rescoring or a diagnosis, the page shows the revised result and lists what was recorded. */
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
    shown.value?.comparisons.find(
      ({ reference, config }) =>
        config === route.query.config &&
        (!route.query.reference || reference === route.query.reference),
    ) ?? shown.value?.comparisons[0],
);
const selectedPair = ({ reference, config }: ComparisonOutcome) =>
  reference === outcome.value?.reference && config === outcome.value.config;
/** What the sample size planner takes to say what the observed gap would have needed. */
const observed = computed(() => {
  const main = outcome.value?.main_tasks;
  const plan = experiment.value?.plan;
  if (!main || !plan || !shown.value) return undefined;
  return {
    baselinePassRate: main.baseline_pass_rate,
    expectedPassRate: main.config_pass_rate,
    trials: plan.trialsPerTask.main,
    mainTasks: plan.tasks.filter((task) => task.main).length,
    comparedConfigs: plan.compared.length,
    plannedComparisons: shown.value.method.comparisons,
  };
});
const leftOut = computed(() => {
  const counted = current.value?.countedAsFailures.comparisons.find(selectedPair);
  return leavesOut.value && current.value && counted
    ? { trials: current.value.awaitingDiagnosis, recorded: counted.verdict }
    : undefined;
});
/** Each result of the chosen comparison that stands, the recorded ones first. Nothing recorded is altered. */
const revisions = computed(() => {
  const result = workedOut.value;
  if (!result?.revised || !outcome.value) return [];
  const { scoreVersion = 1, recordedAtScore } = result;
  const forms = [{ number: 1, comparisons: result.countedAsFailures.comparisons }];
  if (recordedAtScore)
    forms.push({
      number: scoreVersion,
      comparisons: recordedAtScore.countedAsFailures.comparisons,
    });
  const pairs = [outcome.value.reference, outcome.value.config].join(',');
  return [
    ...forms.flatMap(({ number, comparisons }) => {
      const comparison = comparisons.find(selectedPair);
      if (!comparison) return [];
      return [
        {
          name: `Recorded verdict · Score version ${String(number)}`,
          comparison,
          trials: 'Recorded trials',
          filters: {
            scoring: 'recorded',
            scoreVersion: String(number),
            pair: pairs,
            main: 'true',
            'awaiting-diagnosis': undefined,
          },
        },
      ];
    }),
    {
      name: `Revised · Score version ${String(scoreVersion)}`,
      comparison: outcome.value,
      trials: 'Revised trials',
      filters: { scoring: 'current', pair: pairs, main: 'true' },
    },
  ];
});

const showRevisionVerdicts = computed(() =>
  revisions.value.some((r) => r.comparison.verdict !== 'inconclusive'),
);
const axis = computed(() =>
  experiment.value?.review.comparisons.find(
    (c) => c.referenceId === outcome.value?.reference && c.configVersionId === outcome.value.config,
  ),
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
/** Offer only pairs outside the locked plan, in either direction. */
const choices = computed(() => {
  const configs = experiment.value?.plan.compared ?? [];
  const key = (a: string, b: string) => [a, b].sort().join('/');
  const planned = new Set(
    experiment.value?.plan.comparisons?.map((p) => key(p.referenceId, p.configVersionId)),
  );
  const canCompare = (a: string, b: string) => a !== b && !planned.has(key(a, b));
  return {
    references: configs.filter((a) =>
      configs.some((b) => canCompare(a.configVersionId, b.configVersionId)),
    ),
    others: (id: string | undefined) =>
      configs.filter((b) => id && canCompare(id, b.configVersionId)),
  };
});
const fromConfig = computed(
  () =>
    choices.value.references.find((c) => c.configVersionId === first.value)?.configVersionId ??
    choices.value.references[0]?.configVersionId,
);
const others = computed(() => choices.value.others(fromConfig.value));
const toConfig = computed(
  () =>
    others.value.find((c) => c.configVersionId === second.value)?.configVersionId ??
    others.value[0]?.configVersionId,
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
  <ExperimentFailure
    v-if="failure ?? noResults"
    :project-id
    :experiment-id
    :read="!!experiment"
    :retry="[retry, retryResults]"
    >{{ failure ?? noResults }}</ExperimentFailure
  >
  <LoadingState v-else-if="!results || !experiment" />
  <template v-if="experiment && labels">
    <ExperimentHead :project-id="projectId" :experiment="experiment">
      <template v-if="experiment.state === 'completed' && workedOut" #actions>
        <div class="page-actions">
          <TrialsLink v-if="experiment.demo" :filters="{ 'counts-as': 'failed' }"
            >Failed trials</TrialsLink
          >
          <ExportLinks :project-id="projectId" :experiment-id="experimentId" verb="Export" />
          <RouterLink
            v-if="holds(session, 'report.edit', projectId, experiment.owner.id)"
            class="button primary"
            :to="{ name: 'experiment-report', params: { projectId, experimentId }, query }"
            >Write report</RouterLink
          >
        </div>
      </template>
    </ExperimentHead>
    <AppNote v-if="results?.state === 'trials not ended'" locked>
      Results are shown once every trial has ended.<template v-if="scored"> {{ scored }}.</template>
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
      <AwaitingDiagnosisFilter link-trials :count="current?.awaitingDiagnosis ?? 0" />
      <ListDetail
        wide
        label="Compared config"
        :items="shown.comparisons"
        :selected="outcome"
        :item-key="(item) => item.reference + '/' + item.config"
        @choose="
          router.replace({
            query: { ...route.query, reference: $event.reference, config: $event.config },
          })
        "
      >
        <template #item="{ item: one }"
          ><b class="label"
            ><ConfigName :name="labels.name(one.config)" :place="labels.place(one.config)" />
            <span v-if="experiment.plan.comparisons?.length" class="muted">
              against {{ labels.inSentence(one.reference) }}</span
            >
          </b>
          <VerdictBadge :verdict="one.verdict" />
          <span v-if="one.main_tasks" class="change">
            <b>{{ showPoints(one.main_tasks.points) }}</b>
            <span class="muted"> points</span>
          </span>
        </template>
        <AppCard v-if="workedOut.revised" title="Revised results">
          <template v-if="workedOut.revised.at" #aside>{{
            showMoment(workedOut.revised.at)
          }}</template>
          <p>Reason: {{ workedOut.revised.why }}</p>
          <DataTable :min-width="620">
            <thead>
              <tr>
                <th scope="col">Result</th>
                <th v-if="showRevisionVerdicts" scope="col">Verdict</th>
                <th scope="col" class="number">Points</th>
                <th scope="col" class="number">Interval</th>
                <th scope="col" class="number">Evidence</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="one in revisions" :key="one.name">
                <th scope="row">{{ one.name }}</th>
                <td v-if="showRevisionVerdicts">
                  <VerdictBadge :verdict="one.comparison.verdict">—</VerdictBadge>
                </td>
                <td class="number">
                  {{
                    one.comparison.main_tasks ? showPoints(one.comparison.main_tasks.points) : '—'
                  }}
                </td>
                <td class="number">
                  {{
                    one.comparison.main_tasks
                      ? `${showInterval(one.comparison.main_tasks.interval)}, ${showPercent(one.comparison.main_tasks.interval.level)}`
                      : '—'
                  }}
                </td>
                <td class="number">
                  <TrialsLink :filters="one.filters">{{ one.trials }}</TrialsLink>
                </td>
              </tr>
            </tbody>
          </DataTable>
          <p class="muted">
            Recorded verdicts count trials awaiting diagnosis as failures. The figures below are the
            revised ones.
          </p>
        </AppCard>
        <VerdictCard
          :outcome="outcome"
          :method="shown.method"
          :labels="labels"
          :confidence-level="experiment.plan.analysis.confidenceLevel"
          :minimum-difference="experiment.plan.analysis.minimumDifference"
          :left-out="leftOut"
          ><ComparisonAxis v-if="axis" :comparison="axis"
        /></VerdictCard>
        <RouterLink
          v-if="experiment.state === 'completed' && !experiment.demo"
          class="link"
          :to="{
            path: '/projects/' + projectId + '/dashboard',
            query: {
              ...query,
              outcomes: experimentId,
              reference: outcome.reference,
              config: outcome.config,
            },
          }"
          >Compare original outcomes on the dashboard</RouterLink
        >
        <PlanFollowUp
          v-if="
            observed &&
            experiment.state === 'completed' &&
            outcome.verdict === 'inconclusive' &&
            current?.countedAsFailures.comparisons.some(
              (c) => selectedPair(c) && c.verdict === 'inconclusive',
            ) &&
            holds(session, 'experiment.run', projectId)
          "
          :address="address()"
          :project-id
          :observed
          :comparison="{ referenceId: outcome.reference, configVersionId: outcome.config }"
        />
      </ListDetail>
      <AnalysisConditions
        :limitations="limitations"
        :overrides="experiment.review.overrides"
        :reviews="workedOut.reviews"
        :score="score"
        :scored="scored"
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
        :matrix="experiment.plan.matrix"
        :address="address()"
        :project-id="projectId"
        :outcome="outcome"
        :labels="labels"
        :leaves-out="leavesOut"
      />
      <LowSignalTasks v-if="!experiment.demo" :project-id :experiment-id />
      <CostAndSpend
        :leaves-out="leavesOut"
        :address="address()"
        :configs="shown.configs"
        :labels="labels"
      />
      <AppCard
        v-if="experiment.state === 'completed' && choices.references.length"
        title="Compare other configs"
      >
        <form class="toolbar" @submit.prevent="explore">
          <FormField v-slot="{ field }" label="Baseline">
            <select v-bind="field" :value="fromConfig" @change="first = selectedConfig($event)">
              <option
                v-for="c in choices.references"
                :key="c.configVersionId"
                :value="c.configVersionId"
              >
                {{ c.label }}
              </option>
            </select>
          </FormField>
          <FormField v-slot="{ field }" label="Compared config">
            <select v-bind="field" :value="toConfig" @change="second = selectedConfig($event)">
              <option v-for="c in others" :key="c.configVersionId" :value="c.configVersionId">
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
.label {
  min-width: min(100%, 12ch);
  max-width: 100%;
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
