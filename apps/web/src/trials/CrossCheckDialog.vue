<script setup lang="ts">
import { configVersionListSchema } from '@goblet/api/config';
import {
  CROSS_CHECK_TRIALS as limits,
  crossCheckEstimateSchema,
  type CrossCheckEstimate,
} from '@goblet/api/cross-check';
import { startedTrialSchema } from '@goblet/api/trial';
import { computed, ref, useId, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { sayFormula } from '../experiments/result-figures';
import AppNote from '../ui/AppNote.vue';
import CheckOption from '../ui/CheckOption.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import { configVersionName, harnessName } from '../ui/words';
import { showCost, showCount, showDuration } from './trace-figures';

const props = defineProps<{ projectId: string; trialId: string; original: string }>();
defineEmits<{ close: [] }>();
const form = useId();
const route = useRoute(),
  router = useRouter();
const { data, failure, retry } = useAnswer(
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
  <ModalDialog title="Cross-check" @close="$emit('close')">
    <p class="muted">
      The same task version runs on other configs. These trials count in no verdict.
    </p>
    <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
    <LoadingState v-else-if="!configs" />
    <p v-else-if="!configs.length">No other config versions available.</p>
    <form v-else :id="form" class="stack" @submit.prevent="submit">
      <fieldset :disabled="busy">
        <legend>Config versions</legend>
        <div class="options">
          <CheckOption
            v-for="c in configs"
            :key="c.versionId"
            v-model="configVersionIds"
            :value="c.versionId"
            :name="configVersionName(c)"
            :note="`${harnessName(c.harness.name)}, ${c.model}`"
            stacked
          />
        </div>
      </fieldset>
      <FormField
        v-slot="{ field }"
        label="Trials per config"
        :hint="`From ${limits.minimum} to ${limits.maximum}.`"
      >
        <input
          v-bind="field"
          v-model.number="trialsPerConfig"
          class="few"
          required
          type="number"
          :disabled="busy"
          :min="limits.minimum"
          :max="limits.maximum"
        />
      </FormField>
      <FormField v-slot="{ field }" label="Hypothesis">
        <textarea
          v-bind="field"
          v-model.trim="hypothesis"
          required
          rows="2"
          maxlength="5000"
          :disabled="busy"
        />
      </FormField>
      <AppNote v-if="estimate" announce>
        <b
          >Estimated spend:
          {{ estimate.costUsd === null ? 'unknown' : showCost(estimate.costUsd) }}</b
        >, {{ showCount(estimate.tokens) }} tokens, {{ showDuration(estimate.seconds * 1000) }}
        <p class="muted">{{ sayFormula(estimate.formula) }}</p>
      </AppNote>
    </form>
    <template #actions="{ close }">
      <ErrorNote v-if="problem">{{ problem }}</ErrorNote>
      <button
        v-if="configs?.length"
        class="button primary"
        :form="form"
        :disabled="busy || !configVersionIds.length || !hypothesis"
      >
        {{ estimate ? 'Start cross-check' : 'Estimate spend' }}
      </button>
      <button type="button" class="button" @click="close()">Cancel</button>
    </template>
  </ModalDialog>
</template>

<style scoped>
fieldset {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

legend {
  margin-bottom: 4px;
  padding: 0;
  color: var(--muted);
}

.options {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr));
  gap: 8px;
  max-height: 32vh;
  overflow: auto;
}

.few {
  max-width: 120px;
}

form {
  overflow-wrap: anywhere;
}
</style>
