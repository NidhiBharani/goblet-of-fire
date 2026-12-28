<script setup lang="ts">
import PairPicker from '../configs/PairPicker.vue';
import type { ConfigPair } from '@goblet/api/config';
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
import { sayFormula } from '../experiments/result-figures';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import { showCost, showCount, showDuration } from './trace-figures';

const props = defineProps<{ projectId: string; trialId: string }>();
defineEmits<{ close: [] }>();
const form = useId();
const route = useRoute(),
  router = useRouter();
let next = 1;
const choices = ref<{ id: number; pair?: ConfigPair | undefined }[]>([{ id: 0 }]);
const pairs = computed(() => choices.value.flatMap((c) => (c.pair ? [c.pair] : [])));
const trialsPerConfig = ref(limits.default),
  hypothesis = ref('');
const estimate = ref<CrossCheckEstimate>();
const { busy, run, failure: problem } = useAction();
watch([pairs, trialsPerConfig, hypothesis], () => {
  estimate.value = undefined;
  problem.value = undefined;
});
function submit() {
  return run(async () => {
    const { projectId, trialId } = props;
    const path = '/projects/' + projectId + '/trials/' + trialId + '/cross-checks';
    const selection = {
      pairs: pairs.value,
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
    <form :id="form" class="stack" @submit.prevent="submit">
      <fieldset v-for="(choice, i) in choices" :key="choice.id" :disabled="busy">
        <legend>Config {{ i + 1 }}</legend>
        <div class="fields">
          <PairPicker v-model="choice.pair" :base="'/projects/' + projectId" :disabled="busy" />
        </div>
        <button v-if="choices.length > 1" type="button" class="link" @click="choices.splice(i, 1)">
          Remove config {{ i + 1 }}
        </button>
      </fieldset>
      <div>
        <button type="button" class="button" :disabled="busy" @click="choices.push({ id: next++ })">
          Add config
        </button>
      </div>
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
        class="button primary"
        :form="form"
        :disabled="busy || pairs.length !== choices.length || !hypothesis"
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

.few {
  max-width: 120px;
}

form {
  overflow-wrap: anywhere;
}
</style>
