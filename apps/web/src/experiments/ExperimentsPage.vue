<script setup lang="ts">
import EvaluationTabs from '../reports/EvaluationTabs.vue';
import LoadingState from '../ui/LoadingState.vue';
import EmptyState from '../ui/EmptyState.vue';
import PageHead from '../ui/PageHead.vue';
import DataTable from '../ui/DataTable.vue';
import { experimentListSchema, experimentStateNames } from '@goblet/api/experiment';
import { computed, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import ErrorNote from '../ui/ErrorNote.vue';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import PersonName from '../ui/PersonName.vue';
import StateBadge from '../ui/StateBadge.vue';
import TableDetails from '../ui/TableDetails.vue';
import StateLine from '../ui/StateLine.vue';
import { counted } from '../ui/words';
import NewExperimentDialog from './NewExperimentDialog.vue';
import DuplicateDialog from './DuplicateDialog.vue';
import ExperimentStateBadge from './ExperimentStateBadge.vue';
import { dollars } from './result-figures';
import { useAwaitingDiagnosis } from './awaiting-diagnosis';
import AwaitingDiagnosisFilter from './AwaitingDiagnosisFilter.vue';
import VerdictBadge from './VerdictBadge.vue';
import { showDayOf, showMoment } from './show-moment';

const route = useRoute();
const { choice, query } = useAwaitingDiagnosis();
const props = defineProps<{ projectId: string }>();
const session = useSession();
const router = useRouter();
const {
  data: experiments,
  failure,
  retry,
} = useAnswer(
  () =>
    `/projects/${props.projectId}/experiments` +
    (choice.value === 'left-out' ? '?awaitingDiagnosis=leftOut' : ''),
  experimentListSchema,
);
const mayPlan = computed(
  () =>
    holds(session.value, 'experiment.run', props.projectId) &&
    holds(session.value, 'config.view', props.projectId),
);

// A second field can change before the session check for the first navigation returns.
const filters = ref(route.query);
watch(
  () => route.query,
  (value) => {
    filters.value = value;
  },
);
function filter(key: string) {
  return computed({
    get: () => {
      const value = filters.value[key];
      return typeof value === 'string' ? value : '';
    },
    set: (value: string) => {
      const { [key]: previous, ...other } = filters.value;
      if (previous === value) return;
      filters.value = value ? { ...other, [key]: value } : other;
      void router.replace({ query: filters.value });
    },
  });
}
const search = filter('search');
const status = filter('status');
const ownerId = filter('ownerId');
const filtered = computed(() => search.value || status.value || ownerId.value);
const owners = computed(
  () => new Map(experiments.value?.map(({ owner }) => [owner.id, owner.name])),
);
const matches = computed(() => {
  const term = search.value.trim().toLowerCase();
  return (experiments.value ?? []).filter(
    ({ name, variable, state, owner }) =>
      (!status.value || status.value === state) &&
      (!ownerId.value || ownerId.value === owner.id) &&
      (name.toLowerCase().includes(term) || variable?.toLowerCase().includes(term)),
  );
});
const awaiting = computed(() => matches.value.reduce((sum, row) => sum + row.awaitingDiagnosis, 0));

/** The experiment whose copy is being looked at. */
const duplicating = ref<string>();

/** The dialog that names a new draft is open. */
const naming = ref(false);
</script>

<template>
  <PageHead title="Experiments">
    <span class="muted">Every evaluation of a model, harness or setting change</span>
    <template #actions
      ><button v-if="mayPlan" class="button primary" type="button" @click="naming = true">
        New experiment
      </button></template
    >
  </PageHead>
  <EvaluationTabs :project-id />
  <ErrorNote v-if="failure" what="Experiments" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!experiments" />
  <EmptyState v-if="experiments?.length === 0" title="No experiments yet">
    An experiment compares configs with a baseline on the same tasks. A draft costs nothing.
  </EmptyState>
  <AppCard v-else-if="experiments">
    <div class="toolbar">
      <div class="field">
        <label for="search">Search</label>
        <input id="search" v-model="search" type="search" placeholder="Name or variable" />
      </div>
      <div class="field">
        <label for="status">Status</label>
        <select id="status" v-model="status">
          <option value="">Any</option>
          <option v-for="(label, value) in experimentStateNames" :key="value" :value="value">
            {{ label }}
          </option>
        </select>
      </div>
      <div class="field">
        <label for="owner">Owner</label>
        <select id="owner" v-model="ownerId">
          <option value="">Anyone</option>
          <option v-for="[id, owner] in owners" :key="id" :value="id">{{ owner }}</option>
        </select>
      </div>
      <AwaitingDiagnosisFilter :count="awaiting" />
    </div>
    <div class="page-actions">
      <span class="muted" aria-live="polite"
        >{{ filtered ? matches.length + ' of ' : '' }}{{ counted(experiments.length, 'experiment')
        }}{{ filtered ? '' : ', newest first' }}</span
      >
      <button
        v-if="filtered || choice === 'left-out'"
        class="link"
        type="button"
        @click="router.replace({ query: {} })"
      >
        Clear filters
      </button>
    </div>
    <div v-if="!matches.length" class="none">
      <b>No matching experiments</b>
      <p class="muted">Change the search or clear the filters.</p>
    </div>
    <DataTable v-else :min-width="860">
      <thead>
        <tr>
          <th scope="col">Experiment</th>
          <th scope="col">Variable</th>
          <th scope="col">Status</th>
          <th scope="col">Results</th>
          <th scope="col">Owner</th>
          <th scope="col" class="number">Spend</th>
          <th scope="col" class="number">Ended</th>
          <th v-if="mayPlan" scope="col"><span class="hidden-text">Action</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="experiment in matches" :key="experiment.id">
          <th scope="row">
            <RouterLink
              class="name table-preview"
              :title="experiment.name"
              :to="{
                name:
                  experiment.state === 'draft'
                    ? 'experiment-plan'
                    : experiment.state === 'completed'
                      ? 'experiment-results'
                      : 'experiment-run',
                query,
                params: { projectId, experimentId: experiment.id },
              }"
            >
              {{ experiment.name }}</RouterLink
            >
            {{ ' ' }}
            <StateBadge v-if="experiment.demo" tone="neutral" sign="locked">Demo</StateBadge>
          </th>
          <td>
            <template v-if="experiment.variable">{{ experiment.variable }}</template>
            <span v-else class="muted">—</span>
          </td>
          <td>
            <ExperimentStateBadge :state="experiment.state" />
            <TableDetails
              :fold="experiment.overLimits.length > 1"
              :summary="'Over a limit · ' + counted(experiment.overLimits.length, 'issue')"
            >
              <p v-for="text in experiment.overLimits" :key="text">
                <StateLine tone="bad" state="Over a limit">{{ text }}</StateLine>
              </p>
            </TableDetails>
          </td>
          <td>
            <StateBadge v-if="experiment.state === 'cancelled'" tone="neutral"
              >No verdict, cancelled</StateBadge
            >
            <template v-else-if="experiment.state === 'completed'">
              <RouterLink
                v-if="experiment.verdicts.length > 1"
                class="link comparisons"
                :to="{
                  name: 'experiment-results',
                  params: { projectId, experimentId: experiment.id },
                  query,
                }"
                >{{ counted(experiment.verdicts.length, 'comparison') }}</RouterLink
              >
              <template v-else-if="experiment.verdicts[0]">
                <StateBadge
                  v-if="
                    experiment.verdicts[0].verdict === 'no_verdict' &&
                    (experiment.verdicts[0].mainTasks ?? experiment.mainTasks) < 10
                  "
                  tone="neutral"
                >
                  No verdict,
                  {{
                    counted(experiment.verdicts[0].mainTasks ?? experiment.mainTasks, 'main task')
                  }}
                </StateBadge>
                <VerdictBadge
                  v-else
                  :verdict="experiment.verdicts[0].verdict"
                  :points="experiment.verdicts[0].points"
                  >—</VerdictBadge
                >
              </template>
              <span v-else class="muted">Being worked out</span>
              <p v-if="experiment.leftOut && experiment.awaitingDiagnosis" class="muted">
                Left out: {{ experiment.awaitingDiagnosis }} awaiting diagnosis
              </p>
            </template>
            <span v-else class="muted">—</span>
          </td>
          <td><PersonName :name="experiment.owner.name" /></td>
          <td class="number">
            <span v-if="experiment.costUsd === null" class="muted">Unknown</span>
            <template v-else>{{ dollars(experiment.costUsd) }}</template>
          </td>
          <td class="number">
            <time
              v-if="experiment.endedAt"
              :datetime="experiment.endedAt"
              :title="showMoment(experiment.endedAt)"
              >{{ showDayOf(experiment.endedAt) }}</time><span v-else class="muted">—</span>
          </td>
          <td v-if="mayPlan" class="number">
            <button
              class="link"
              type="button"
              :aria-label="`Duplicate ${experiment.name}`"
              @click="duplicating = experiment.id"
            >
              Duplicate
            </button>
          </td>
        </tr>
      </tbody>
    </DataTable>
  </AppCard>
  <NewExperimentDialog v-if="naming" :project-id="projectId" @close="naming = false" />
  <DuplicateDialog
    v-if="duplicating"
    :project-id="projectId"
    :experiment-id="duplicating"
    @close="duplicating = undefined"
  />
</template>

<style scoped>
.none {
  padding: 12px 0;
}

th[scope='row'] {
  overflow-wrap: anywhere;
}

.comparisons {
  white-space: nowrap;
}
</style>
