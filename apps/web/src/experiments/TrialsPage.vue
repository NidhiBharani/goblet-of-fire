<script setup lang="ts">
import { experimentSchema, experimentTrialsSchema } from '@goblet/api/experiment';
import { categorySchema, filtersSchema } from '@goblet/api/failures';
import { checkTypeSchema, measureNames, measureSchema } from '@goblet/api/task';
import { computed } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import { categoryNames } from '../trials/categories';
import ResultBadge from '../trials/ResultBadge.vue';
import { checkTypeNames } from '../tasks/check-types';
import AppCard from '../ui/AppCard.vue';
import ConfigName from '../ui/ConfigName.vue';
import FilterPills from '../ui/FilterPills.vue';
import { labelPlan } from './plan-labels';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ExperimentFailure from './ExperimentFailure.vue';
import LoadingState from '../ui/LoadingState.vue';
import ExperimentHead from './ExperimentHead.vue';
import AwaitingDiagnosisFilter from './AwaitingDiagnosisFilter.vue';
import { useAwaitingDiagnosis } from './awaiting-diagnosis';
const props = defineProps<{ projectId: string; experimentId: string }>();
const route = useRoute();
const router = useRouter();
const COUNTS = 'counts-as';
const { choice, query } = useAwaitingDiagnosis();
const scoring = computed(() => ({
  ...query.value,
  scoring: route.query.scoring,
  scoreVersion: route.query.scoreVersion,
}));
const path = () => '/projects/' + props.projectId + '/experiments/' + props.experimentId;
const { data: experiment, failure, retry } = useAnswer(path, experimentSchema);
const labels = computed(() => experiment.value && labelPlan(experiment.value.plan));
/** All but how a trial counts, which is chosen here, so that each choice has its count. */
const parameters = computed(() => {
  const params = new URLSearchParams();
  for (const key of filtersSchema.keyof().options) {
    const value = route.query[key];
    if (key !== COUNTS && typeof value === 'string') params.set(key, value);
  }
  params.set('awaiting-diagnosis', route.query.only === 'awaiting' ? 'only' : choice.value);
  return params.toString();
});
const {
  data,
  failure: problem,
  retry: retryTrials,
} = useAnswer(() => path() + '/trials?' + parameters.value, experimentTrialsSchema);
const matching = computed(() => {
  const place = (id: string) => labels.value?.place(id) ?? 0;
  return data.value
    ?.filter((t) => {
      const { pair, only, category, task, config } = route.query;
      // The recorded pages of the demo answer without the filters of the address.
      if (
        t.demo &&
        ((category && t.category !== category) ||
          (task && t.taskVersionId !== task) ||
          (config && t.configVersionId !== config))
      )
        return false;
      if (typeof pair === 'string' && !pair.split(',').includes(t.configVersionId)) return false;
      return only !== 'faults' || t.result?.startsWith('not_scored_');
    })
    .sort(
      (a, b) =>
        Number(b.main) - Number(a.main) ||
        (a.taskName ?? '').localeCompare(b.taskName ?? '') ||
        place(a.configVersionId) - place(b.configVersionId) ||
        a.index - b.index,
    );
});
const kinds = ['passed', 'failed', 'not-scored'] as const;
const kindNames = { passed: 'Passed', failed: 'Failed', 'not-scored': 'Not scored' };
const kind = computed(() => {
  const value = route.query[COUNTS];
  return typeof value === 'string' ? value : undefined;
});
const rows = computed(() =>
  matching.value?.filter(({ countsAs, state }) => {
    if (kind.value === 'cancelled') return state === 'cancelled';
    if (kind.value === 'scored') return countsAs === 'passed' || countsAs === 'failed';
    return kind.value === undefined || countsAs === kind.value;
  }),
);
const cancelled = computed(
  () => matching.value?.filter(({ state }) => state === 'cancelled').length ?? 0,
);
const choices = computed(() => [
  {
    id: undefined,
    name: 'All',
    count: matching.value?.length ?? 0,
    pressed: kind.value === undefined,
  },
  ...kinds.map((id) => ({
    id,
    name: kindNames[id],
    count: matching.value?.filter(({ countsAs }) => countsAs === id).length ?? 0,
    pressed: kind.value === id,
  })),
  // Only a run that was cancelled has these, and they count as nothing.
  ...(cancelled.value
    ? [
        {
          id: 'cancelled',
          name: 'Cancelled',
          count: cancelled.value,
          pressed: kind.value === 'cancelled',
        },
      ]
    : []),
]);
function choose(value: string | undefined) {
  return router.replace({ query: { ...route.query, [COUNTS]: value } });
}
/** What the figure that led here narrowed the list to, in words. */
const narrowedTo = computed(() => {
  const text = (key: string) => {
    const value = route.query[key];
    return typeof value === 'string' ? value : undefined;
  };
  const category = categorySchema.safeParse(text('category'));
  const measure = measureSchema.safeParse(text('measure'));
  const grader = checkTypeSchema.safeParse(text('grader'));
  const { value } = labels;
  const config = text('config');
  return [
    config && (value?.name(config) ?? 'One config'),
    text('pair') &&
      text('pair')
        ?.split(',')
        .map((id) => value?.name(id))
        .join(' and '),
    text('task') && (data.value?.[0]?.taskName ?? 'One task'),
    text('agent') && 'One agent',
    text('main') && (text('main') === 'true' ? 'Main tasks' : 'Other tasks'),
    category.success && categoryNames[category.data],
    measure.success && `Tasks that measure ${measureNames[measure.data].toLowerCase()}`,
    grader.success && checkTypeNames[grader.data],
    text('grader') === 'rubric' && 'Rubric',
    kind.value === 'scored' && 'Scored',
    text('only') === 'awaiting' && 'Awaiting diagnosis',
    text('only') === 'faults' && 'Faults',
  ].filter((part) => typeof part === 'string' && part !== '');
});
</script>

<template>
  <ExperimentHead v-if="experiment" :project-id="projectId" :experiment="experiment" />
  <ExperimentFailure
    v-if="failure || problem"
    :project-id
    :experiment-id
    :read="!!experiment"
    :retry="[retry, retryTrials]"
    >{{ failure || problem }}</ExperimentFailure
  >
  <LoadingState v-else-if="!experiment || !labels || !rows" />
  <EmptyState
    v-else-if="!['completed', 'cancelled'].includes(experiment.state)"
    title="Trial results unavailable"
    >Results are available after the experiment completes.</EmptyState
  >
  <template v-else>
    <AwaitingDiagnosisFilter />
    <AppCard title="Trials">
      <template #aside>
        <template v-if="route.query.scoring === 'recorded'">Recorded results</template>
        <span v-if="data?.[0]?.scoreVersion">Score version {{ data[0].scoreVersion }}</span>
      </template>
      <div class="toolbar">
        <FilterPills label="Result" :choices="choices" @choose="choose" />
        <p v-if="narrowedTo.length">
          <span class="muted">Only:</span> {{ narrowedTo.join(', ') }}
          <RouterLink class="link clear" :to="{ query: scoring }">All trials</RouterLink>
        </p>
      </div>
      <p v-if="!rows.length" class="muted">No matching trials.</p>
      <DataTable v-else class="trials" :max-rows="20">
        <thead>
          <tr>
            <th>Task</th>
            <th>Trial</th>
            <th>Result</th>
            <th class="wide">Config</th>
            <th class="wide">Failure category</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="trial in rows" :key="trial.id">
            <th scope="row">
              <b v-if="trial.demo">Demo · </b>{{ trial.taskName }}
              <span v-if="!trial.main" class="muted">other task</span>
              <ConfigName
                class="narrow muted"
                :name="labels.name(trial.configVersionId)"
                :place="labels.place(trial.configVersionId)"
              />
            </th>
            <td class="trial">
              <RouterLink
                class="link"
                :to="{
                  name: 'trial',
                  params: { projectId, trialId: trial.id },
                  query: { ...scoring, task: trial.taskVersionId, config: trial.configVersionId },
                }"
                >Trial {{ trial.index }}</RouterLink
              >
            </td>
            <td>
              <ResultBadge :result="trial.result" :state="trial.state" />
              <span
                v-if="choice === 'left-out' && trial.result === 'failed_awaiting_diagnosis'"
                class="muted"
              >
                left out</span
              >
              <p v-if="trial.category" class="narrow muted">
                Category: {{ categoryNames[trial.category] }}
              </p>
            </td>
            <td class="wide">
              <ConfigName
                :name="labels.name(trial.configVersionId)"
                :place="labels.place(trial.configVersionId)"
              />
            </td>
            <td class="wide">
              <template v-if="trial.category">{{ categoryNames[trial.category] }}</template>
            </td>
          </tr>
        </tbody>
      </DataTable>
    </AppCard>
  </template>
</template>

<style scoped>
/* A row is as high as its badge. */
.trials {
  --lines: 1.18;
}

/* On a phone the config stands under the task and the category under the result, all in view. */
.trials .narrow {
  display: none;
}

@media (max-width: 860px) {
  .trials {
    --lines: 3;
  }

  .wide {
    display: none;
  }

  .trials .narrow {
    display: flex;
  }
}

@media (min-width: 861px) {
  .trials :deep(table) {
    min-width: 640px;
  }
}

.trial {
  white-space: nowrap;
}

.clear {
  margin-left: 8px;
}
</style>
