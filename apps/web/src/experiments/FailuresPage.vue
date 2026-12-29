<script setup lang="ts">
import TableDetails from '../ui/TableDetails.vue';
import { experimentSchema, experimentTrialsSchema } from '@goblet/api/experiment';
import { failuresSchema } from '@goblet/api/failures';
import { computed, ref } from 'vue';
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
import ExperimentFailure from './ExperimentFailure.vue';
import LoadingState from '../ui/LoadingState.vue';
import ExperimentHead from './ExperimentHead.vue';
import AwaitingDiagnosisFilter from './AwaitingDiagnosisFilter.vue';
import { useAwaitingDiagnosis } from './awaiting-diagnosis';
import { counted } from '../ui/words';
import { labelPlan } from './plan-labels';
import TrialsLink from './TrialsLink.vue';
const signed = (change: number) => (change > 0 ? '+' : '−') + String(Math.abs(change));
const props = defineProps<{ projectId: string; experimentId: string }>();
const { choice, query } = useAwaitingDiagnosis();
const path = () => '/projects/' + props.projectId + '/experiments/' + props.experimentId;
const filter = () => '?awaiting-diagnosis=' + choice.value;
const { data: experiment, failure, retry } = useAnswer(path, experimentSchema);
const {
  data,
  failure: problem,
  retry: retryFailures,
  readAgain,
} = useAnswer(() => path() + '/failures' + filter(), failuresSchema);
const {
  data: unknown,
  failure: missing,
  retry: retryUnknown,
  readAgain: reload,
} = useAnswer(
  () => path() + '/trials' + filter() + '&counts-as=failed&category=unknown',
  experimentTrialsSchema,
);
const labels = computed(() => experiment.value && labelPlan(experiment.value.plan));
/** The configs in the order and the colours of the plan, as on Results. */
const configs = computed(() =>
  (data.value?.configs ?? [])
    .map(({ configVersionId: id, baseline }) => ({
      id,
      baseline,
      name: labels.value?.name(id) ?? '',
      place: labels.value?.place(id) ?? 0,
    }))
    .sort((a, b) => a.place - b.place),
);
/** The categories that have a failure, the most frequent first. */
const categories = computed(() =>
  (data.value?.rows ?? [])
    .map(({ category, counts }) => ({
      category,
      total: counts.reduce((sum, { failed }) => sum + failed, 0),
      bars: configs.value.map((config) => {
        const count = counts.find(({ configVersionId }) => configVersionId === config.id);
        return { config, failed: count?.failed ?? 0, change: count?.change ?? 0 };
      }),
    }))
    .sort((a, b) => b.total - a.total),
);
const found = computed(() => categories.value.filter(({ total }) => total > 0));
const none = computed(() =>
  categories.value.filter(({ total }) => total === 0).map((c) => categoryNames[c.category]),
);
/** One scale for every bar, so that any two compare. */
const maximum = computed(() =>
  Math.max(1, ...found.value.flatMap(({ bars }) => bars.map(({ failed }) => failed))),
);

const FIRST = 8;
const all = ref(false);
const toClassify = computed(() =>
  (unknown.value ?? [])
    // The recorded pages of the demo answer without the filter of the address.
    .filter((t) => !t.demo || (t.countsAs === 'failed' && t.category === 'unknown'))
    .sort(
      (a, b) =>
        (a.taskName ?? '').localeCompare(b.taskName ?? '') ||
        (labels.value?.place(a.configVersionId) ?? 0) -
          (labels.value?.place(b.configVersionId) ?? 0) ||
        a.index - b.index,
    ),
);
const listed = computed(() => (all.value ? toClassify.value : toClassify.value.slice(0, FIRST)));

function refresh() {
  void readAgain();
  void reload();
}
</script>

<template>
  <ExperimentHead v-if="experiment" :project-id="projectId" :experiment="experiment" />
  <ExperimentFailure
    v-if="failure || problem || missing"
    :project-id
    :experiment-id
    :read="!!experiment"
    :retry="[retry, retryFailures, retryUnknown]"
    >{{ failure || problem || missing }}</ExperimentFailure
  >
  <LoadingState v-else-if="!data || !experiment || !labels || !unknown" />
  <EmptyState v-else-if="data.state === 'cancelled'" title="No failure counts">
    The run was cancelled, so its failures are not counted. Finished trials can still be read.
    <template #actions
      ><RouterLink class="link" :to="{ name: 'experiment-trials', query }">Trials</RouterLink>
    </template>
  </EmptyState>
  <EmptyState v-else-if="data.state !== 'completed'" title="Failures unavailable"
    >Failure counts are shown only after the experiment completes.</EmptyState
  >
  <template v-else>
    <AwaitingDiagnosisFilter />
    <EmptyState v-if="!found.length" title="No failed trials"
      >No failures match the current choice.</EmptyState
    >
    <div v-else class="columns">
      <AppCard title="Failures by category">
        <DataTable>
          <thead>
            <tr>
              <th class="category">Category</th>
              <th>Failed trials and change from the baseline</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="{ category, bars, total } in found" :key="category">
              <th scope="row" class="category">
                {{ categoryNames[category] }}
                <p class="muted">{{ descriptions[category] }}</p>
              </th>
              <td>
                <TableDetails
                  :fold="bars.length > 2"
                  :summary="counted(total, 'failure') + ' across ' + counted(bars.length, 'config')"
                  ><div v-for="{ config, failed, change } in bars" :key="config.id" class="bar">
                    <ConfigName :name="config.name" :place="config.place" />
                    <ShareBar bare :share="failed / maximum" :colour="configColour(config.place)" />
                    <TrialsLink
                      class="figure"
                      :filters="{ config: config.id, category, 'counts-as': 'failed' }"
                      >{{ failed }}</TrialsLink
                    >
                    <span class="muted figure">{{
                      config.baseline ? '' : change === 0 ? 'Same' : signed(change)
                    }}</span>
                  </div></TableDetails
                >
              </td>
            </tr>
          </tbody>
        </DataTable>
        <p v-if="none.length" class="muted">None in {{ none.join(', ') }}.</p>
      </AppCard>
      <AppCard title="Needs classification"
        ><template #aside>
          <TrialsLink :filters="{ category: 'unknown', 'counts-as': 'failed' }">{{
            counted(toClassify.length, 'trial')
          }}</TrialsLink>
        </template>
        <p v-if="!toClassify.length" class="muted">No trials need classification.</p>
        <p v-else-if="!experiment.plan.inspection.suggestFailureCauses" class="muted">
          AI failure suggestions are off in Settings.
        </p>
        <div v-if="toClassify.length" class="rows">
          <article v-for="trial in listed" :key="trial.id">
            <FailureCategory
              :project-id="projectId"
              :trial-id="trial.id"
              category="unknown"
              :suggestion="trial.suggestion ?? null"
              @saved="refresh"
            >
              <div class="trial">
                <RouterLink
                  class="link"
                  :to="{ name: 'trial', params: { projectId, trialId: trial.id }, query }"
                  >{{ trial.demo ? 'Demo · ' : '' }}{{ trial.taskName
                  }}<span class="hidden-text">, trial {{ trial.index }}</span></RouterLink
                >
                <p class="muted">
                  <ConfigName
                    :name="labels.name(trial.configVersionId)"
                    :place="labels.place(trial.configVersionId)"
                  />, trial {{ trial.index }}
                </p>
              </div>
            </FailureCategory>
          </article>
        </div>
        <button
          v-if="toClassify.length > FIRST"
          type="button"
          class="link"
          :aria-expanded="all"
          @click="all = !all"
        >
          {{ all ? 'Show fewer' : `Show all ${toClassify.length}` }}
        </button>
      </AppCard>
    </div>
  </template>
</template>

<style scoped>
.category {
  width: 34%;
  vertical-align: top;
}

.bar {
  display: grid;
  grid-template-columns: minmax(0, 120px) minmax(0, 1fr) 36px 40px;
  align-items: center;
  gap: 2px 10px;
}

.figure {
  text-align: right;
}

.trial {
  position: relative;
  min-width: 0;
}

article:first-child {
  padding-top: 0;
}

article:last-child {
  padding-bottom: 0;
}

@media (max-width: 860px) {
  .bar {
    grid-template-columns: minmax(0, 1fr) 30px 40px;
    padding-bottom: 6px;
  }

  .bar svg {
    grid-row: 2;
    grid-column: 1 / -1;
  }
}
</style>
