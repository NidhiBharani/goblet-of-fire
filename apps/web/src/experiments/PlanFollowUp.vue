<script setup lang="ts">
import { followUpAnswerSchema } from '@goblet/api/experiment-options';
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import AppCard from '../ui/AppCard.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';

/** A new experiment on a question this one left open. Nothing is added to this one. */
const props = defineProps<{ address: string; projectId: string }>();
const gap = ref<number>();
const router = useRouter();
const { run, busy, failure } = useAction();
function plan() {
  return run(async () => {
    const next = await callApi('POST', props.address + '/follow-up', {
      answer: followUpAnswerSchema,
      body: { gapPoints: gap.value },
      limitMs: 120000,
    });
    await router.push({
      name: 'experiment-plan',
      params: { projectId: props.projectId, experimentId: next.id },
    });
  });
}
</script>
<template>
  <AppCard title="Follow-up experiment">
    <p>
      A follow-up is a new draft on the same question, with as many tasks and trials as the gap
      needs. Its report lists every earlier experiment and its verdicts.
    </p>
    <form @submit.prevent="plan">
      <FormField label="Gap to detect, points" hint="A smaller gap needs more main tasks.">
        <template #default="{ field }">
          <input
            v-bind="field"
            v-model.number="gap"
            type="number"
            min="0.000001"
            max="100"
            step="any"
            required
          />
        </template>
        <template #action>
          <button class="button" :disabled="busy">Plan follow-up</button>
        </template>
      </FormField>
    </form>
    <LoadingState v-if="busy">Working out the sample size. This can take a minute.</LoadingState>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  </AppCard>
</template>
