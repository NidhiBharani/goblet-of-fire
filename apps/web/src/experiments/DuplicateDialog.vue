<script setup lang="ts">
import TableDetails from '../ui/TableDetails.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import LoadingState from '../ui/LoadingState.vue';
import DataTable from '../ui/DataTable.vue';
import { copyPreviewSchema, madeExperimentSchema } from '@goblet/api/experiment';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import ErrorNote from '../ui/ErrorNote.vue';
import { callApi, reasonOf } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import StateBadge from '../ui/StateBadge.vue';
import StateLine from '../ui/StateLine.vue';
import { counted, configVersionName, harnessBuild } from '../ui/words';

/** What a copy of an experiment would hold, with what has changed since, before it is made. */
const props = defineProps<{ projectId: string; experimentId: string }>();
const emit = defineEmits<{ close: [] }>();
const router = useRouter();

const address = () => `/projects/${props.projectId}/experiments/${props.experimentId}`;
const {
  data: preview,
  failure,
  retry,
} = useAnswer(() => `${address()}/copy-preview`, copyPreviewSchema);

/** The newest versions the person takes. Every other task keeps the version it has. */
const taken = ref<string[]>([]);

const counts = computed(() => {
  const main = preview.value?.tasks.filter((task) => task.main).length ?? 0;
  const other = (preview.value?.tasks.length ?? 0) - main;
  return `${main.toLocaleString('en')} main, ${other.toLocaleString('en')} other`;
});
/** The tasks there is something to say about, each with what does not fit in the version chosen. */
const marked = computed(() =>
  (preview.value?.tasks ?? [])
    .filter(({ newest, misfits }) => newest !== null || misfits.length > 0)
    .map((task) => {
      const { newest } = task;
      const chosen = newest && taken.value.includes(newest.versionId) ? newest : task;
      return { ...task, chosen };
    }),
);

function choose(newestId: string, event: Event): void {
  const others = taken.value.filter((id) => id !== newestId);
  const takes = event.target instanceof HTMLSelectElement && event.target.value === newestId;
  taken.value = takes ? [...others, newestId] : others;
}

const busy = ref(false);
const refusal = ref<string>();

async function duplicate(): Promise<void> {
  busy.value = true;
  refusal.value = undefined;
  try {
    const { id } = await callApi('POST', `${address()}/copies`, {
      body: { newerTaskVersionIds: taken.value },
      answer: madeExperimentSchema,
    });
    const { projectId } = props;
    await router.push({ name: 'experiment-plan', params: { projectId, experimentId: id } });
  } catch (error) {
    refusal.value = reasonOf(error);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <ModalDialog
    v-slot="{ close }"
    :title="preview ? `Duplicate ${preview.name}` : 'Duplicate'"
    @close="emit('close')"
  >
    <form class="stack" @submit.prevent="duplicate">
      <ErrorNote v-if="refusal ?? failure" :retry>{{ refusal ?? failure }}</ErrorNote>
      <LoadingState v-else-if="!preview" />
      <DataTable v-if="preview" class="components">
        <thead>
          <tr>
            <th scope="col">Component</th>
            <th scope="col">Value in copy</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="preview.configs.length === 0">
            <th scope="row">Configs</th>
            <td>None</td>
          </tr>
          <tr v-for="config in preview.configs" :key="config.versionId">
            <th scope="row">{{ config.label ?? 'Baseline' }}</th>
            <td>
              {{ preview.plan.matrix ? config.name : configVersionName(config) }}
              <p class="muted">{{ harnessBuild(config.harness) }}, {{ config.model }}</p>
              <TableDetails
                :fold="config.misfits.length > 1"
                :summary="'Not allowed · ' + counted(config.misfits.length, 'issue')"
                ><p v-for="text in config.misfits" :key="text">
                  <StateLine tone="bad" state="Not allowed">{{ text }}</StateLine>
                </p></TableDetails
              >
            </td>
          </tr>
          <tr>
            <th scope="row">Tasks</th>
            <td>{{ counts }}</td>
          </tr>
          <tr v-for="task in marked" :key="task.versionId">
            <th scope="row">{{ task.name }}</th>
            <td>
              <template v-if="task.newest">
                <StateBadge tone="warn">Newer version</StateBadge>
                <select
                  :aria-label="`Version of ${task.name}`"
                  :value="task.chosen.versionId"
                  @change="choose(task.newest.versionId, $event)"
                >
                  <option :value="task.versionId">Version {{ task.number }}, original</option>
                  <option :value="task.newest.versionId">
                    Version {{ task.newest.number }}, newest
                  </option>
                </select>
              </template>
              <template v-else>Version {{ task.number }}</template>
              <TableDetails
                :fold="task.chosen.misfits.length > 1"
                :summary="'Not allowed · ' + counted(task.chosen.misfits.length, 'issue')"
                ><p v-for="text in task.chosen.misfits" :key="text">
                  <StateLine tone="bad" state="Not allowed">{{ text }}</StateLine>
                </p></TableDetails
              >
            </td>
          </tr>
          <tr>
            <th scope="row">Trials per task</th>
            <td>{{ preview.trialsPerTask.main }} main, {{ preview.trialsPerTask.other }} other</td>
          </tr>
          <tr v-for="{ name, value } in preview.settings" :key="name">
            <th scope="row">{{ name }}</th>
            <td>{{ value }}</td>
          </tr>
          <tr>
            <th scope="row">Hypothesis</th>
            <td>Not copied</td>
          </tr>
        </tbody>
      </DataTable>
      <div class="page-actions">
        <button class="button primary" type="submit" :disabled="busy || !preview">
          Open duplicate
        </button>
        <button class="button" type="button" @click="close()">Cancel</button>
      </div>
    </form>
  </ModalDialog>
</template>

<style scoped>
.components {
  max-height: 60vh;
}

th:first-child {
  width: 34%;
  overflow-wrap: anywhere;
}

td {
  overflow-wrap: anywhere;
}

tbody > tr > * {
  vertical-align: top;
}

select {
  margin-left: 8px;
}
</style>
