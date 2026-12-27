<script setup lang="ts">
import LoadingState from '../ui/LoadingState.vue';
import EmptyState from '../ui/EmptyState.vue';
import PageHead from '../ui/PageHead.vue';
import DataTable from '../ui/DataTable.vue';
import {
  experimentListSchema,
  experimentStateNames,
  madeExperimentSchema,
} from '@goblet/api/experiment';
import { computed, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import ErrorNote from '../ui/ErrorNote.vue';
import { holds, useSession } from '../access/session';
import { callApi, reasonOf } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import StateBadge from '../ui/StateBadge.vue';
import DuplicateDialog from './DuplicateDialog.vue';
import ExperimentStateBadge from './ExperimentStateBadge.vue';

import { sayUsd } from '@goblet/api/plan-settings';
import { useAwaitingDiagnosis } from './awaiting-diagnosis';
import AwaitingDiagnosisFilter from './AwaitingDiagnosisFilter.vue';
import VerdictBadge from './VerdictBadge.vue';
import { showMoment } from './show-moment';

import SetupPicker from './SetupPicker.vue';
import { useUnsavedDrafts } from './unsaved-drafts';
const drafts = useUnsavedDrafts();
const savedSetupId = ref('');
const route = useRoute();
const { choice, query } = useAwaitingDiagnosis();
const props = defineProps<{ projectId: string }>();
const session = useSession();
const router = useRouter();
const { data: experiments, failure } = useAnswer(
  () =>
    `/projects/${props.projectId}/experiments` +
    (choice.value === 'left-out' ? '?awaitingDiagnosis=leftOut' : ''),
  experimentListSchema,
);
const mayPlan = computed(() => holds(session.value, 'experiment.run', props.projectId));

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

const name = ref('');
const busy = ref(false);
const refusal = ref<string>();

async function create(): Promise<void> {
  busy.value = true;
  refusal.value = undefined;
  try {
    const { id, notMatched } = await callApi('POST', `/projects/${props.projectId}/experiments`, {
      body: { name: name.value, savedSetupId: savedSetupId.value || undefined },
      answer: madeExperimentSchema,
    });
    if (notMatched?.length) drafts.unmatched.set(id, notMatched);
    await router.push({
      name: 'experiment-plan',
      params: { projectId: props.projectId, experimentId: id },
    });
  } catch (error) {
    refusal.value = reasonOf(error);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <PageHead title="Experiments">
    <span class="muted">Every evaluation of a model, harness or setting change</span>

    <template #actions
      ><form v-if="mayPlan" class="page-actions" @submit.prevent="create">
        <SetupPicker :key="projectId" :project-id v-model="savedSetupId" />
        <label for="name" class="muted">Name</label>
        <input id="name" v-model="name" class="input" required maxlength="120" autocomplete="off" />
        <button class="button primary" type="submit" :disabled="busy">New experiment</button>
      </form></template
    >
  </PageHead>
  <ErrorNote v-if="refusal ?? failure">{{ refusal ?? failure }}</ErrorNote>
  <LoadingState v-else-if="!experiments" />
  <EmptyState v-if="experiments?.length === 0" title="No experiments yet">
    An experiment compares configs with a baseline on the same tasks. A draft costs nothing.
  </EmptyState>
  <section v-else-if="experiments" class="card stack">
    <div class="page-actions">
      <label for="search">Search</label>
      <input
        id="search"
        v-model="search"
        type="search"
        class="input"
        placeholder="Name or variable"
      />
      <label for="status">Status</label>
      <select id="status" v-model="status">
        <option value="">Any</option>
        <option v-for="(label, value) in experimentStateNames" :key="value" :value="value">
          {{ label }}
        </option>
      </select>
      <label for="owner">Owner</label>
      <select id="owner" v-model="ownerId">
        <option value="">Anyone</option>
        <option v-for="[id, owner] in owners" :key="id" :value="id">{{ owner }}</option>
      </select>
      <AwaitingDiagnosisFilter :count="awaiting" />
    </div>
    <div class="page-actions">
      <span class="muted" aria-live="polite"
        >{{ filtered ? matches.length + ' of ' : '' }}{{ experiments.length }} experiments{{
          filtered ? '' : ', newest first'
        }}</span
      >
      <button
        v-if="filtered || choice === 'left-out'"
        class="button"
        type="button"
        @click="router.replace({ query: {} })"
      >
        Clear filters
      </button>
    </div>
    <EmptyState v-if="!matches.length" title="No matching experiments"
      >Change the search or clear the filters.</EmptyState
    >
    <DataTable v-else :min-width="820">
      <thead>
        <tr>
          <th scope="col">Experiment</th>
          <th scope="col">Variable</th>
          <th scope="col">Status</th>
          <th scope="col">Verdict</th>
          <th scope="col">Owner</th>
          <th scope="col">Spend</th>
          <th scope="col">Ended</th>
          <td v-if="mayPlan"></td>
        </tr>
      </thead>
      <tbody>
        <tr v-for="experiment in matches" :key="experiment.id">
          <th scope="row">
            <RouterLink
              class="link"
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
              {{ experiment.name }}
            </RouterLink>
          </th>
          <td>{{ experiment.variable ?? '—' }}</td>
          <td>
            <ExperimentStateBadge :state="experiment.state" />
            <template v-if="experiment.overLimits.length > 0">
              <StateBadge class="mark" tone="bad">Over a limit</StateBadge>
              <p v-for="text in experiment.overLimits" :key="text" class="muted">{{ text }}</p>
            </template>
          </td>
          <td>
            <StateBadge v-if="experiment.state === 'cancelled'" tone="neutral"
              >No verdict, cancelled</StateBadge
            >
            <template v-else-if="experiment.state === 'completed'">
              <p v-for="one in experiment.verdicts" :key="one.configVersionId">
                <span v-if="experiment.verdicts.length > 1">{{ one.label }} · </span>
                <StateBadge
                  v-if="
                    one.verdict === 'no_verdict' && (one.mainTasks ?? experiment.mainTasks) < 10
                  "
                  tone="neutral"
                  >No verdict, {{ one.mainTasks ?? experiment.mainTasks }} main
                  {{ (one.mainTasks ?? experiment.mainTasks) === 1 ? 'task' : 'tasks' }}</StateBadge
                >
                <VerdictBadge v-else :verdict="one.verdict" />
              </p>
              <span v-if="!experiment.verdicts.length" class="muted">Being worked out</span>
              <p v-if="experiment.leftOut && experiment.awaitingDiagnosis" class="muted">
                Left out · {{ experiment.awaitingDiagnosis }} awaiting diagnosis
              </p>
            </template>
            <template v-else>—</template>
          </td>
          <td>{{ experiment.owner.name }}</td>
          <td class="mono">
            {{ experiment.costUsd === null ? 'Unknown' : sayUsd(experiment.costUsd) }}
          </td>
          <td>
            <time v-if="experiment.endedAt" :datetime="experiment.endedAt">{{
              showMoment(experiment.endedAt)
            }}</time><template v-else>—</template>
          </td>
          <td v-if="mayPlan" class="action">
            <button
              class="button"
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
  </section>
  <DuplicateDialog
    v-if="duplicating"
    :project-id="projectId"
    :experiment-id="duplicating"
    @close="duplicating = undefined"
  />
</template>

<style scoped>
.mark {
  margin-left: 6px;
}

th {
  overflow-wrap: anywhere;
}

thead td {
  border-bottom: 1px solid var(--border);
}

.action {
  text-align: right;
}
</style>
