<script setup lang="ts">
import { experimentSchema, experimentTrialsSchema } from '@goblet/api/experiment';
import { failuresSchema } from '@goblet/api/failures';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import { categoryNames, descriptions } from '../trials/categories';
import FailureCategory from '../trials/FailureCategory.vue';
import AppCard from '../ui/AppCard.vue';
import ShareBar from '../ui/charts/ShareBar.vue';
import ConfigName from '../ui/ConfigName.vue';
import { configColour } from '../ui/config-colour';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import ExperimentHead from './ExperimentHead.vue';
import AwaitingDiagnosisFilter from './AwaitingDiagnosisFilter.vue';
import { useAwaitingDiagnosis } from './awaiting-diagnosis';
import TrialsLink from './TrialsLink.vue';
const props = defineProps<{ projectId: string; experimentId: string }>();
const { choice, query } = useAwaitingDiagnosis();
const path = () => '/projects/' + props.projectId + '/experiments/' + props.experimentId;
const filter = () => '?awaiting-diagnosis=' + choice.value;
const { data: experiment, failure } = useAnswer(path, experimentSchema);
const {
  data,
  failure: problem,
  readAgain,
} = useAnswer(() => path() + '/failures' + filter(), failuresSchema);
const {
  data: unknown,
  failure: missing,
  readAgain: reload,
} = useAnswer(
  () => path() + '/trials' + filter() + '&counts-as=failed&category=unknown',
  experimentTrialsSchema,
);
const maximum = computed(() =>
  Math.max(1, ...(data.value?.rows.flatMap((r) => r.counts.map((c) => c.failed)) ?? [])),
);
function refresh() {
  void readAgain();
  void reload();
}
</script>
<template>
  <ExperimentHead v-if="experiment" :project-id="projectId" :experiment="experiment" />
  <ErrorNote v-if="failure || problem || missing">{{ failure || problem || missing }}</ErrorNote>
  <LoadingState v-else-if="!data || !experiment || !unknown" />
  <template v-else>
    <AwaitingDiagnosisFilter />
    <EmptyState v-if="data.state !== 'completed'" title="Failures unavailable"
      >Failure counts are shown only after the experiment completes.</EmptyState
    >
    <EmptyState
      v-else-if="!data.rows.some((row) => row.counts.some((c) => c.failed))"
      title="No failed trials"
      >No failures match the current choice.</EmptyState
    >
    <div v-else class="columns">
      <AppCard title="Failures by category">
        <p class="muted">Failed trials by config · Change from the baseline in parentheses.</p>
        <DataTable :min-width="460">
          <thead>
            <tr>
              <th>Category</th>
              <th class="number" v-for="(c, i) in data.configs" :key="c.configVersionId">
                <ConfigName :name="c.name" :place="i" /> {{ c.baseline ? '· Baseline' : '' }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in data.rows" :key="row.category">
              <th scope="row">
                {{ categoryNames[row.category] }}
                <p class="muted">{{ descriptions[row.category] }}</p>
              </th>
              <td class="number" v-for="(cell, i) in row.counts" :key="cell.configVersionId">
                <TrialsLink
                  :filters="{
                    config: cell.configVersionId,
                    category: row.category,
                    'counts-as': 'failed',
                  }"
                >
                  {{ cell.failed }}
                  <span v-if="!data.configs[i]?.baseline"
                    >({{ cell.change > 0 ? '+' : '' }}{{ cell.change }})</span
                  >
                  <ShareBar thin :share="cell.failed / maximum" :colour="configColour(i)" />
                </TrialsLink>
              </td>
            </tr></tbody
        ></DataTable>
      </AppCard>
      <AppCard title="Needs classification"
        ><template #aside>
          <TrialsLink :filters="{ category: 'unknown', 'counts-as': 'failed' }">{{
            data.toClassify.length
          }}</TrialsLink>
        </template>
        <p v-if="!unknown.length">No trials need classification.</p>
        <p v-if="!experiment.plan.inspection.suggestFailureCauses" class="muted">
          AI failure suggestions are off in Settings.
        </p>
        <article
          v-for="trial in unknown.filter(
            (t) => !t.demo || (t.countsAs === 'failed' && t.category === 'unknown'),
          )"
          :key="trial.id"
          class="stack"
        >
          <RouterLink
            class="link"
            :to="{ name: 'trial', params: { projectId, trialId: trial.id }, query }"
            >{{ trial.demo ? 'Demo · ' : '' }}{{ trial.taskName }}, trial {{ trial.index }} ·
            {{ trial.configName }}</RouterLink
          >
          <FailureCategory
            :project-id="projectId"
            :trial-id="trial.id"
            category="unknown"
            :suggestion="trial.suggestion ?? null"
            @saved="refresh"
          />
        </article>
      </AppCard>
    </div>
  </template>
</template>
<style scoped>
article {
  border-top: 1px solid var(--border);
  padding-top: 10px;
  overflow-wrap: anywhere;
}
</style>
