<script setup lang="ts">
import { labelSchema } from '@goblet/api/judge';
import { computed, ref, watch } from 'vue';
import { z } from 'zod';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import StateBadge from '../ui/StateBadge.vue';
import { useCalibrationReplies } from './judges';

/** The replies a judge is compared with, and labelling them. */
const { data, failure, readAgain } = useCalibrationReplies();
const { run, busy, failure: problem, notice } = useAction();
const open = ref(false);
const selected = ref<number>();
const labelled = computed(() => data.value?.filter((r) => r.labels).length ?? 0);
const current = computed(
  () =>
    data.value?.find((r) => r.number === selected.value) ??
    data.value?.find((r) => !r.labels) ??
    data.value?.[0],
);
const marks = ref<{ id: string; met: boolean | null; note: string }[]>([]);
watch(
  current,
  (r) => {
    marks.value =
      r?.criteria.map((c) => ({
        id: c.id,
        met: r.labels?.find((m) => m.id === c.id)?.met ?? null,
        note: r.labels?.find((m) => m.id === c.id)?.note ?? '',
      })) ?? [];
  },
  { immediate: true },
);
function save() {
  return run(async () => {
    const number = current.value?.number;
    if (!number) return;
    await callApi('PUT', '/calibration-replies/' + String(number) + '/labels', {
      answer: z.object({ number: z.number(), labels: labelSchema }),
      body: marks.value,
    });
    await readAgain();
    selected.value = data.value?.find((r) => !r.labels)?.number ?? number;
    return 'Reply ' + String(number) + ' saved.';
  });
}
function choose(event: Event) {
  if (!(event.target instanceof HTMLSelectElement)) return;
  selected.value = Number(event.target.value);
}
</script>
<template>
  <AppCard title="Labelled replies">
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <LoadingState v-else-if="!data" />
    <template v-else>
      <p>{{ labelled }} of {{ data.length }} replies are labelled by a person.</p>
      <button class="button" @click="open = true">
        {{ labelled < data.length ? 'Label replies' : 'View all ' + data.length }}
      </button>
    </template>
  </AppCard>
  <ModalDialog v-if="open && current && data" title="Labelled replies" @close="open = false">
    <form id="labels" class="stack" @submit.prevent="save">
      <FormField v-slot="{ field }" label="Reply">
        <select v-bind="field" :value="current.number" :disabled="busy" @change="choose($event)">
          <option v-for="r in data" :key="r.number" :value="r.number">
            {{ r.number }}, {{ r.labels ? 'labelled' : 'to label'
            }}{{ r.knownBad ? ', known bad' : '' }}
          </option>
        </select>
      </FormField>
      <p>{{ current.question }}</p>
      <p class="quoted">{{ current.reply }}</p>
      <p v-if="current.knownBad"><StateBadge tone="bad">Known bad reply</StateBadge></p>
      <DataTable fixed :min-width="460">
        <thead>
          <tr>
            <th scope="col">Criterion</th>
            <th scope="col" class="mark">Mark</th>
            <th scope="col">Human note</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(m, i) in marks" :key="m.id">
            <th scope="row">
              {{ current.criteria[i]?.text }}
              <div v-if="current.criteria[i]?.required" class="muted">Required</div>
            </th>
            <td>
              <select v-model="m.met" required :aria-label="'Mark ' + m.id">
                <option :value="null" disabled>Choose</option>
                <option :value="true">Met</option>
                <option :value="false">Not met</option>
              </select>
            </td>
            <td><input v-model="m.note" required :aria-label="'Human note ' + m.id" /></td>
          </tr>
        </tbody>
      </DataTable>
      <ActionNote :failure="problem" :notice />
    </form>
    <template #actions="{ close }">
      <button
        class="button primary"
        form="labels"
        :disabled="busy || marks.some((m) => m.met === null || !m.note.trim())"
      >
        Save labels
      </button>
      <button class="button" type="button" @click="close">Close</button>
    </template>
  </ModalDialog>
</template>

<style scoped>
.mark {
  width: 120px;
}

td > :is(select, input) {
  width: 100%;
}
</style>
