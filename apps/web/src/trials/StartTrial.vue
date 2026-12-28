<script setup lang="ts">
import type { ConfigPair } from '@goblet/api/config';
import { startedTrialSchema } from '@goblet/api/trial';
import { ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import PairPicker from '../configs/PairPicker.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';

const props = defineProps<{ projectId: string; taskVersionId: string }>();
const router = useRouter();
const pair = ref<ConfigPair>();
const { busy, run, failure } = useAction();
watch(pair, () => (failure.value = undefined));
function start() {
  return run(async () => {
    if (!pair.value) return;
    const { id } = await callApi('POST', '/projects/' + props.projectId + '/trials', {
      body: { ...pair.value, taskVersionId: props.taskVersionId },
      answer: startedTrialSchema,
    });
    await router.push({ name: 'trial', params: { projectId: props.projectId, trialId: id } });
  });
}
</script>
<template>
  <div class="start">
    <form class="page-actions" @submit.prevent="start">
      <PairPicker v-model="pair" :base="'/projects/' + projectId" :disabled="busy" />
      <button class="button primary" type="submit" :disabled="busy || !pair">Start trial</button>
    </form>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  </div>
</template>
<style scoped>
.start {
  min-width: 0;
  max-width: 100%;
}
form {
  align-items: flex-end;
}
form :deep(.field) {
  max-width: min(240px, 100%);
}
</style>
