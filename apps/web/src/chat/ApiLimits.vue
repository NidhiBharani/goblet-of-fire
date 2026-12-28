<script setup lang="ts">
import { ref, watch } from 'vue';
import { z } from 'zod';
import { callApi } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import { useAction } from '../api/use-action';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { showCost } from '../trials/trace-figures';

const props = defineProps<{ path: string; manage: boolean }>();
const schema = z.object({
  callsPerMinute: z.number(),
  dailySpendUsd: z.number(),
  spentTodayUsd: z.number(),
  unknownReplies: z.number(),
});
const {
  data,
  failure: loadError,
  readAgain,
  retry,
} = useAnswer(() => props.path + '/api-limits', schema);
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
  <AppCard title="Limits">
    <ErrorNote v-if="failure || loadError" :retry>{{ failure || loadError }}</ErrorNote>
    <LoadingState v-if="!data && !loadError" />
    <form v-if="data" class="stack" @submit.prevent="save">
      <div class="fields">
        <FormField v-slot="{ field }" label="Calls per minute"
          ><input
            v-bind="field"
            v-model.number="calls"
            :readonly="!manage"
            required
            type="number"
            min="1"
        /></FormField>
        <FormField v-slot="{ field }" label="Daily spend, $"
          ><input
            v-bind="field"
            v-model.number="spend"
            :readonly="!manage"
            required
            type="number"
            min="0"
            step="any"
        /></FormField>
      </div>
      <p>
        Spent today (UTC)
        <template v-if="data.unknownReplies"
          >at least <b>{{ showCost(data.spentTodayUsd) }}</b>. {{ data.unknownReplies }}
          {{ data.unknownReplies === 1 ? 'reply has' : 'replies have' }} no known price.</template
        >
        <b v-else>{{ showCost(data.spentTodayUsd) }}</b>
      </p>
      <p class="muted">Chat and API calls share both limits.</p>
      <AppNote v-if="notice" tone="good" announce>{{ notice }}</AppNote>
      <button v-if="manage" class="button" :disabled="busy">Save limits</button>
    </form>
  </AppCard>
</template>
<style scoped>
.fields {
  --field-width: 110px;
}
</style>
