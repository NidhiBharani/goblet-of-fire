<script setup lang="ts">
import { followUpAnswerSchema } from '@goblet/api/experiment-options';
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import AppCard from '../ui/AppCard.vue';
import FormField from '../ui/FormField.vue';
import ErrorNote from '../ui/ErrorNote.vue';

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
      The sample size planner sizes a new draft for the same question. The report lists every
      earlier experiment and its verdicts.
    </p>
    <form class="page-actions" @submit.prevent="plan">
      <FormField label="Gap to detect, points" v-slot="{ field }">
        <input
          v-bind="field"
          type="number"
          min="0.000001"
          max="100"
          step="any"
          required
          v-model.number="gap"
        />
      </FormField>
      <button class="button" :disabled="busy">Plan follow-up</button>
    </form>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  </AppCard>
</template>
