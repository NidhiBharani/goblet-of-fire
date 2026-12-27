<script setup lang="ts">
import { configVersionListSchema } from '@goblet/api/config';
import {
  CROSS_CHECK_TRIALS as limits,
  crossCheckEstimateSchema,
  type CrossCheckEstimate,
} from '@goblet/api/cross-check';
import { startedTrialSchema } from '@goblet/api/trial';
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import { showCost, showCount, showDuration } from './trace-figures';

const props = defineProps<{ projectId: string; trialId: string; original: string }>();
defineEmits<{ close: [] }>();
const route = useRoute(),
  router = useRouter();
const { data, failure } = useAnswer(
  () => '/projects/' + props.projectId + '/config-versions',
  configVersionListSchema,
);
const configs = computed(() => data.value?.filter((c) => c.versionId !== props.original));
const configVersionIds = ref<string[]>([]),
  trialsPerConfig = ref(limits.default),
  hypothesis = ref('');
const estimate = ref<CrossCheckEstimate>();
const { busy, run, failure: problem } = useAction();
watch([configVersionIds, trialsPerConfig, hypothesis], () => (estimate.value = undefined));
function submit() {
  return run(async () => {
    const { projectId, trialId } = props;
    const path = '/projects/' + projectId + '/trials/' + trialId + '/cross-checks';
    const selection = {
      configVersionIds: configVersionIds.value,
      trialsPerConfig: trialsPerConfig.value,
    };
    if (!estimate.value) {
      estimate.value = await callApi('POST', path + '/estimate', {
        body: selection,
        answer: crossCheckEstimateSchema,
      });
      return;
    }
    estimate.value = undefined;
    const { id } = await callApi('POST', path, {
      body: { ...selection, hypothesis: hypothesis.value },
      answer: startedTrialSchema,
    });
    await router.push({
      name: 'cross-check',
      params: { projectId, trialId, crossCheckId: id },
      query: route.query,
    });
  });
}
</script>
<template>
  <ModalDialog labelled-by="cross-title" @close="$emit('close')">
    <form class="stack" @submit.prevent="submit">
      <h2 id="cross-title">Cross-check</h2>
      <p>The same task version runs on other configs. These trials count in no verdict.</p>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <LoadingState v-else-if="!configs" />
      <p v-else-if="!configs.length">No other config versions available.</p>
      <fieldset v-else class="stack" :disabled="busy">
        <legend>Config versions</legend>
        <div class="options">
          <label v-for="c in configs" :key="c.versionId"
            ><input type="checkbox" v-model="configVersionIds" :value="c.versionId" /> {{ c.name }},
            version {{ c.number }} · {{ c.harness.name }} · {{ c.model }}</label
          >
        </div>
        <label class="stack"
          >Trials per config<input
            class="input"
            required
            type="number"
            :min="limits.minimum"
            :max="limits.maximum"
            v-model.number="trialsPerConfig"
        /></label>
        <label class="stack"
          >Hypothesis<textarea required maxlength="5000" v-model.trim="hypothesis" />
        </label>
        <ErrorNote v-if="problem">{{ problem }}</ErrorNote>
        <div v-if="estimate" class="card stack" role="status">
          <b
            >Estimated spend ·
            {{ estimate.costUsd === null ? 'Unknown' : showCost(estimate.costUsd) }}</b
          >
          <p>
            {{ showCount(estimate.tokens) }} tokens · {{ showDuration(estimate.seconds * 1000) }}
          </p>
          <p class="muted">{{ estimate.formula }}</p>
        </div>
        <button class="button primary" :disabled="!configVersionIds.length || !hypothesis">
          {{ estimate ? 'Start cross-check' : 'Estimate spend' }}
        </button>
      </fieldset>
      <button type="button" class="button" @click="$emit('close')">Cancel</button>
    </form>
  </ModalDialog>
</template>
<style scoped>
fieldset {
  border: 0;
  margin: 0;
  padding: 0;
  min-width: 0;
}
.options {
  max-height: 28vh;
  overflow: auto;
}
.options label {
  display: block;
  padding: 5px 0;
}
form {
  overflow-wrap: anywhere;
}
</style>
