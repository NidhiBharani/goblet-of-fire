<script setup lang="ts">
import { ref, watch } from 'vue';
import { z } from 'zod';
import { callApi } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import { useAction } from '../api/use-action';
import ErrorNote from '../ui/ErrorNote.vue';
import { showCost } from '../trials/trace-figures';

const props = defineProps<{ path: string; manage: boolean }>();
const schema = z.object({
  callsPerMinute: z.number(),
  dailySpendUsd: z.number(),
  spentTodayUsd: z.number(),
  unknownReplies: z.number(),
});
const { data, failure: loadError, readAgain } = useAnswer(() => props.path + '/api-limits', schema);
const { run, busy, notice, failure } = useAction();
const calls = ref(0);
const spend = ref(0);
watch(
  data,
  (value) => {
    if (value) {
      calls.value = value.callsPerMinute;
      spend.value = value.dailySpendUsd;
    }
  },
  { immediate: true },
);
function save() {
  return run(async () => {
    await callApi('PUT', props.path + '/api-limits', {
      answer: schema,
      body: { callsPerMinute: calls.value, dailySpendUsd: spend.value },
    });
    await readAgain();
    return 'Limits saved.';
  });
}
</script>
<template>
  <section class="card stack">
    <h2>Limits</h2>
    <ErrorNote v-if="failure || loadError">{{ failure || loadError }}</ErrorNote>
    <form v-if="data" class="stack" @submit.prevent="save">
      <div class="page-actions">
        <div class="field">
          <label for="calls">Calls per minute</label
          ><input
            id="calls"
            v-model.number="calls"
            :readonly="!manage"
            required
            type="number"
            min="1"
          />
        </div>
        <div class="field">
          <label for="spend">Daily spend, $</label
          ><input
            id="spend"
            v-model.number="spend"
            :readonly="!manage"
            required
            type="number"
            min="0"
            step="any"
          />
        </div>
      </div>
      <p>
        Spent today (UTC)
        <b>{{ data.unknownReplies ? 'Unknown' : showCost(data.spentTodayUsd) }}</b>
        <span v-if="data.unknownReplies">
          · {{ showCost(data.spentTodayUsd) }} known, {{ data.unknownReplies }} replies without a
          price</span
        >
      </p>
      <p class="muted">Chat and API calls share both limits.</p>
      <button v-if="manage" class="button" :disabled="busy">Save limits</button>
      <p v-if="notice" role="status">{{ notice }}</p>
    </form>
  </section>
</template>
<style scoped>
.field {
  flex: 1 1 120px;
  min-width: 0;
}
</style>
