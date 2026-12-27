<script setup lang="ts">
import AppCard from '../ui/AppCard.vue';
import { labelSchema } from '@goblet/api/judge';
import { z } from 'zod';
import { ref, computed, watch } from 'vue';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { callApi } from '../api/call-api';
import ErrorNote from '../ui/ErrorNote.vue';
const replies = z.array(
  z.object({
    number: z.number(),
    question: z.string(),
    reply: z.string(),
    knownBad: z.boolean(),
    criteria: z.array(z.object({ id: z.string(), text: z.string(), required: z.boolean() })),
    labels: labelSchema.nullable(),
  }),
);
const { data, failure, readAgain } = useAnswer(() => '/calibration-replies', replies);
const { run, busy, failure: problem, notice } = useAction();
const selected = ref<number>();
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
  <AppCard>
    <h2>Labelled replies · {{ data?.filter((r) => r.labels).length ?? 0 }} of 30</h2>
    <ErrorNote v-if="failure || problem">{{ failure || problem }}</ErrorNote>
    <form v-if="current" class="stack" @submit.prevent="save">
      <label
        >Reply
        <select class="input" :value="current.number" :disabled="busy" @change="choose($event)">
          <option v-for="r in data" :key="r.number" :value="r.number">
            {{ r.number }} · {{ r.labels ? 'Labelled' : 'To label' }}
            {{ r.knownBad ? '· Known bad' : '' }}
          </option>
        </select></label
      >
      <p>{{ current.question }}</p>
      <p class="quoted">{{ current.reply }}</p>
      <div v-for="(m, i) in marks" :key="m.id" class="stack">
        <b
          >{{ current.criteria[i]?.text }}
          {{ current.criteria[i]?.required ? '· Required' : '' }}</b
        >
        <div class="page-actions">
          <select v-model="m.met" class="input" required :aria-label="'Mark ' + m.id">
            <option :value="null" disabled>Choose mark</option>
            <option :value="true">Met</option>
            <option :value="false">Not met</option>
          </select>
          <input
            v-model="m.note"
            class="input"
            required
            :aria-label="'Human note ' + m.id"
            placeholder="Human note"
          />
        </div>
      </div>
      <button
        class="button primary"
        :disabled="busy || marks.some((m) => m.met === null || !m.note.trim())"
      >
        Save labels
      </button>
      <p role="status">{{ notice }}</p>
    </form>
  </AppCard>
</template>
