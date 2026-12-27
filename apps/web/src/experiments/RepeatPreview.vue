<script setup lang="ts">
import { madeExperimentSchema, repeatPreviewSchema } from '@goblet/api/experiment';
import { ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { callApi, reasonOf } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import StateBadge from '../ui/StateBadge.vue';
import CostEstimate from './CostEstimate.vue';

const props = defineProps<{ projectId: string; experimentId: string }>();
const router = useRouter();
const address = () => `/projects/${props.projectId}/experiments/${props.experimentId}`;
const {
  data: preview,
  failure,
  readAgain,
} = useAnswer(() => address() + '/repeat-preview', repeatPreviewSchema);
const accepted = ref(false);
const busy = ref(false);
const refusal = ref<string>();
watch(
  () => preview.value?.changes,
  () => {
    accepted.value = false;
  },
  { flush: 'sync' },
);
async function repeat() {
  if (!preview.value || busy.value) return;
  busy.value = true;
  refusal.value = undefined;
  try {
    const { id } = await callApi('POST', address() + '/repeats', {
      body: { acceptedChanges: accepted.value ? preview.value.changes : [] },
      answer: madeExperimentSchema,
      limitMs: 60000,
    });
    await router.push({
      name: 'experiment-run',
      params: { projectId: props.projectId, experimentId: id },
    });
  } catch (error) {
    refusal.value = reasonOf(error);
    accepted.value = false;
    await readAgain();
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!preview" />
  <template v-else>
    <p class="muted">
      The locked plan runs again with a new seed. Confirming starts a new experiment.
    </p>
    <ul>
      <li v-for="(check, index) in preview.checks" :key="index">
        <span>{{ check.part }} · {{ check.name }}</span>
        <StateBadge :tone="check.matched ? 'good' : 'warn'">{{
          check.matched ? 'Match' : 'Not matched'
        }}</StateBadge>
      </li>
    </ul>
    <CostEstimate :plan="preview.plan" :estimate="preview.estimate" />
    <p v-for="change in preview.changes" :key="change">{{ change }}</p>
    <ErrorNote v-if="preview.blockers.length">{{ preview.blockers.join(' ') }}</ErrorNote>
    <template v-else>
      <label v-if="preview.changes.length"
        ><input v-model="accepted" type="checkbox" :disabled="busy" /> Accept the listed
        changes</label
      >
      <ErrorNote v-if="refusal">{{ refusal }}</ErrorNote>
      <button
        type="button"
        class="button primary"
        :disabled="busy || (preview.changes.length > 0 && !accepted)"
        @click="repeat"
      >
        Confirm and run again
      </button>
    </template>
  </template>
</template>
<style scoped>
ul {
  padding: 0;
  margin: 0;
  max-height: 300px;
  overflow: auto;
}
li {
  display: flex;
  gap: 10px;
  align-items: center;
  justify-content: space-between;
  padding: 5px 0;
  overflow-wrap: anywhere;
}
li + li {
  border-top: 1px solid var(--border);
}
</style>
