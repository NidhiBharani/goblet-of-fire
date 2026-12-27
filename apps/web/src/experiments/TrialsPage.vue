<script setup lang="ts">
import { experimentSchema, experimentTrialsSchema } from '@goblet/api/experiment';
import { filtersSchema } from '@goblet/api/failures';
import { computed } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import { categoryNames } from '../trials/categories';
import { trialResults, trialStates } from '../trials/trial-results';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import ExperimentHead from './ExperimentHead.vue';
import AwaitingDiagnosisFilter from './AwaitingDiagnosisFilter.vue';
import { useAwaitingDiagnosis } from './awaiting-diagnosis';
const props = defineProps<{ projectId: string; experimentId: string }>();
const route = useRoute();
const { choice, query } = useAwaitingDiagnosis();
const scoring = computed(() => ({
  ...query.value,
  scoring: route.query.scoring,
  scoreVersion: route.query.scoreVersion,
}));
const path = () => '/projects/' + props.projectId + '/experiments/' + props.experimentId;
const { data: experiment, failure } = useAnswer(path, experimentSchema);
const parameters = computed(() => {
  const params = new URLSearchParams();
  for (const key of filtersSchema.keyof().options) {
    const value = route.query[key];
    if (typeof value === 'string') params.set(key, value);
  }
  params.set('awaiting-diagnosis', route.query.only === 'awaiting' ? 'only' : choice.value);
  return params.toString();
});
const { data, failure: problem } = useAnswer(
  () => path() + '/trials?' + parameters.value,
  experimentTrialsSchema,
);
const rows = computed(() =>
  data.value?.filter((t) => {
    const { pair, only } = route.query;
    if (t.demo) {
      const counts = route.query['counts-as'];
      if (counts && (counts === 'scored' ? t.countsAs === 'not-scored' : t.countsAs !== counts))
        return false;
      if (route.query.category && t.category !== route.query.category) return false;
      if (route.query.task && t.taskVersionId !== route.query.task) return false;
      if (route.query.config && t.configVersionId !== route.query.config) return false;
    }
    if (typeof pair === 'string' && !pair.split(',').includes(t.configVersionId)) return false;
    return only !== 'faults' || t.result?.startsWith('not_scored_');
  }),
);
</script>
<template>
  <ExperimentHead v-if="experiment" :project-id="projectId" :experiment="experiment" />
  <ErrorNote v-if="failure || problem">{{ failure || problem }}</ErrorNote>
  <LoadingState v-else-if="!experiment || !rows" />
  <template v-else>
    <AwaitingDiagnosisFilter />
    <EmptyState v-if="experiment.state !== 'completed'" title="Trial results unavailable"
      >Results are available after the experiment completes.</EmptyState
    >
    <section v-else class="card stack" aria-label="Trials">
      <div class="page-actions">
        <h2>Trials · {{ rows.length }}</h2>
        <b v-if="route.query.scoring === 'recorded'">Recorded results</b>
        <span v-if="data?.[0]?.scoreVersion">Score version {{ data[0].scoreVersion }}</span>
        <RouterLink class="link" :to="{ query: scoring }">All trials</RouterLink>
        <RouterLink
          v-for="kind in ['passed', 'failed', 'not-scored']"
          :key="kind"
          class="link"
          :to="{ query: { ...scoring, 'counts-as': kind } }"
          >{{ kind.replace('-', ' ') }}</RouterLink
        >
      </div>
      <EmptyState v-if="!rows.length" title="No matching trials"
        >Change the filters or open all trials.</EmptyState
      >
      <DataTable v-else :min-width="580">
        <thead>
          <tr>
            <th>Task</th>
            <th>Config</th>
            <th>Trial</th>
            <th>Result</th>
            <th>Failure category</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="trial in rows" :key="trial.id">
            <th scope="row">
              <b v-if="trial.demo">Demo · </b>{{ trial.taskName }} ·
              {{ trial.main ? 'Main' : 'Other' }}
            </th>
            <td>{{ trial.configName }} · Run {{ trial.runNumber }}</td>
            <td>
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
              {{ trial.result ? trialResults[trial.result].label : trialStates[trial.state].label
              }}<span v-if="choice === 'left-out' && trial.result === 'failed_awaiting_diagnosis'">
                (left out)</span
              >
            </td>
            <td>{{ trial.category ? categoryNames[trial.category] : '—' }}</td>
          </tr>
        </tbody>
      </DataTable>
    </section>
  </template>
</template>
