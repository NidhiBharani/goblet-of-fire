<script setup lang="ts">
import { experimentListSchema, madeExperimentSchema } from '@goblet/api/experiment';
import { computed, ref } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import ErrorNote from '../access/ErrorNote.vue';
import { holds, useSession } from '../access/session';
import { callApi, reasonOf } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import StateBadge from '../StateBadge.vue';
import DuplicateDialog from './DuplicateDialog.vue';
import ExperimentStateBadge from './ExperimentStateBadge.vue';

const props = defineProps<{ projectId: string }>();
const session = useSession();
const router = useRouter();
const { data: experiments, failure } = useAnswer(
  () => `/projects/${props.projectId}/experiments`,
  experimentListSchema,
);
const mayPlan = computed(() => holds(session.value, 'experiment.run', props.projectId));

/** The experiment whose copy is being looked at. */
const duplicating = ref<string>();

const name = ref('');
const busy = ref(false);
const refusal = ref<string>();

async function create(): Promise<void> {
  busy.value = true;
  refusal.value = undefined;
  try {
    const { id } = await callApi('POST', `/projects/${props.projectId}/experiments`, {
      body: { name: name.value },
      answer: madeExperimentSchema,
    });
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
  <header class="page-head">
    <div class="page-title">
      <h1>Experiments</h1>
      <span class="muted">Every evaluation of a model, harness or setting change</span>
    </div>
    <form v-if="mayPlan" class="page-actions" @submit.prevent="create">
      <label for="name" class="muted">Name</label>
      <input id="name" v-model="name" class="input" required maxlength="120" autocomplete="off" />
      <button class="button primary" type="submit" :disabled="busy">New experiment</button>
    </form>
  </header>
  <ErrorNote v-if="refusal ?? failure">{{ refusal ?? failure }}</ErrorNote>
  <section v-if="experiments?.length === 0" class="card stack">
    <h2>No experiments yet</h2>
    <p class="muted">
      An experiment compares configs with a baseline on the same tasks. A draft costs nothing.
    </p>
  </section>
  <section v-else-if="experiments" class="card scroll">
    <table>
      <thead>
        <tr>
          <th scope="col">Experiment</th>
          <th scope="col">Status</th>
          <th scope="col">Owner</th>
          <td v-if="mayPlan"></td>
        </tr>
      </thead>
      <tbody>
        <tr v-for="experiment in experiments" :key="experiment.id">
          <th scope="row">
            <RouterLink
              class="link"
              :to="{
                name: experiment.state === 'draft' ? 'experiment-plan' : 'experiment-run',
                params: { projectId, experimentId: experiment.id },
              }"
            >
              {{ experiment.name }}
            </RouterLink>
          </th>
          <td>
            <ExperimentStateBadge :state="experiment.state" />
            <template v-if="experiment.overLimits.length > 0">
              <StateBadge class="mark" tone="bad">Over a limit</StateBadge>
              <p v-for="text in experiment.overLimits" :key="text" class="muted">{{ text }}</p>
            </template>
          </td>
          <td>{{ experiment.owner.name }}</td>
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
    </table>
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

table {
  min-width: 420px;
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
