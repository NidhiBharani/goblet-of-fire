<script setup lang="ts">
import { configListSchema } from '@goblet/api/config';
import { ref, watch } from 'vue';
import { z } from 'zod';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import { counted } from '../ui/words';
import { cost, estimateSchema } from './judges';

/** Pilot trials with memory off, which say whether a task of several sessions tests memory at all. */
const props = defineProps<{
  /** The task version. */
  path: string;
  configsPath: string;
  /** Some of its pilot trials have no result yet. */
  running: boolean;
}>();
const emit = defineEmits<{ started: [] }>();
const {
  data: configs,
  failure: configError,
  retry,
} = useAnswer(() => props.configsPath, configListSchema);
const estimateAnswer = estimateSchema
  .omit({ modelEntryId: true })
  .extend({ estimateId: z.string(), count: z.number() });
const estimate = ref<z.infer<typeof estimateAnswer>>();
const configVersionId = ref('');
watch(configVersionId, () => {
  estimate.value = undefined;
});
const { run, busy, failure } = useAction();
function next() {
  return run(async () => {
    const url = props.path + '/validation/memory-required';
    const body = { configVersionId: configVersionId.value };
    if (!estimate.value) {
      estimate.value = await callApi('POST', url + '/estimate', { answer: estimateAnswer, body });
      return;
    }
    const { estimateId } = estimate.value;
    // A refusal means that the estimate no longer holds, so the next press asks for a new one.
    estimate.value = undefined;
    await callApi('POST', url, {
      answer: z.object({ trialIds: z.string().array() }),
      body: { ...body, estimateId },
    });
    emit('started');
  });
}
</script>

<template>
  <h3>Memory check</h3>
  <p class="muted">
    Pilot trials with memory off show whether the task tests memory. If one passes, it does not.
    They never count in an experiment.
  </p>
  <FormField v-slot="{ field }" label="Memory check config" class="config">
    <select v-bind="field" v-model="configVersionId" :disabled="busy || running">
      <option value="">Choose config</option>
      <option v-for="c in configs" :key="c.versionId" :value="c.versionId">
        {{ c.name }}, version {{ c.number }}
      </option>
    </select>
  </FormField>
  <p v-if="estimate">{{ counted(estimate.count, 'trial') }}, {{ cost(estimate) }}.</p>
  <button class="button" :disabled="busy || running || !configVersionId" @click="next">
    {{ estimate ? 'Start memory check' : 'Estimate memory check cost' }}
  </button>
  <ErrorNote v-if="failure || configError" :retry>{{ failure || configError }}</ErrorNote>
</template>

<style scoped>
.config {
  max-width: 420px;
}
</style>
