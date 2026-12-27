<script setup lang="ts">
import { copyPreviewSchema, madeExperimentSchema } from '@goblet/api/experiment';
import { computed, onMounted, ref, useTemplateRef } from 'vue';
import { useRouter } from 'vue-router';
import ErrorNote from '../access/ErrorNote.vue';
import { callApi, reasonOf } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import StateBadge from '../StateBadge.vue';

/** What a copy of an experiment would hold, with what has changed since, before it is made. */
const props = defineProps<{ projectId: string; experimentId: string }>();
const emit = defineEmits<{ close: [] }>();
const router = useRouter();

const dialog = useTemplateRef<HTMLDialogElement>('dialog');
onMounted(() => dialog.value?.showModal());

const address = () => `/projects/${props.projectId}/experiments/${props.experimentId}`;
const { data: preview, failure } = useAnswer(() => `${address()}/copy-preview`, copyPreviewSchema);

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
  <dialog ref="dialog" aria-labelledby="duplicate" @close="emit('close')">
    <form class="stack" @submit.prevent="duplicate">
      <h2 id="duplicate">Duplicate {{ preview?.name }}</h2>
      <ErrorNote v-if="refusal ?? failure">{{ refusal ?? failure }}</ErrorNote>
      <div v-if="preview" class="scroll components">
        <table>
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
                {{ config.name }}, version {{ config.number }}
                <span class="muted detail">
                  {{ config.harness.name }} {{ config.harness.version }}, {{ config.model }}
                </span>
                <p v-for="text in config.misfits" :key="text" class="detail">
                  <StateBadge tone="bad">Not allowed</StateBadge> {{ text }}
                </p>
              </td>
            </tr>
            <tr>
              <th scope="row">Agents</th>
              <td>{{ preview.agents.join(', ') || 'None' }}</td>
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
                <p v-for="text in task.chosen.misfits" :key="text" class="detail">
                  <StateBadge tone="bad">Not allowed</StateBadge> {{ text }}
                </p>
              </td>
            </tr>
            <tr>
              <th scope="row">Trials per task</th>
              <td>
                {{ preview.trialsPerTask.main }} main, {{ preview.trialsPerTask.other }} other
              </td>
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
        </table>
      </div>
      <div class="page-actions">
        <button class="button primary" type="submit" :disabled="busy || !preview">
          Open duplicate
        </button>
        <button class="button" type="button" @click="dialog?.close()">Cancel</button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
dialog {
  width: min(620px, calc(100vw - 32px));
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: 8px;
  color: var(--text);
  background: var(--surface);
}

dialog::backdrop {
  background: rgb(20 22 31 / 45%);
}

.components {
  max-height: 60vh;
}

table {
  min-width: 420px;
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

.detail {
  display: block;
  margin-top: 4px;
}

select {
  margin-left: 8px;
}
</style>
