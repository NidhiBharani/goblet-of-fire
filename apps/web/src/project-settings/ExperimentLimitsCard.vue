<script setup lang="ts">
import {
  limitNames,
  limitsInForceSchema,
  numberLimits,
  type Done,
} from '@goblet/api/experiment-limits';
import { computed, ref, watch } from 'vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import { callApi, reasonOf } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import { showMoment } from '../experiments/show-moment';

const path = '/experiment-limits';
const { data: inForce, failure, readAgain, retry } = useAnswer(() => path, limitsInForceSchema);

type Numbers = Record<(typeof numberLimits)[number], number>;
const numbers = ref<Numbers>();
/** One on each line. */
const addresses = ref('');
const busy = ref(false);
const refusal = ref<string>();
const savedAs = ref<number>();

// Only a new version replaces what the person is typing, not every reading of the same one.
watch(
  () => inForce.value?.number,
  () => {
    if (!inForce.value) return;
    const { addresses: list, ...rest } = inForce.value.limits;
    numbers.value = rest;
    addresses.value = list.join('\n');
  },
  { immediate: true },
);

/** What the machine must have for one experiment that uses everything it may. */
const needed = computed(() => {
  if (!numbers.value) return undefined;
  const { concurrentTrials, processors, memoryGb, diskGb } = numbers.value;
  const all = (each: number) => (concurrentTrials * each).toLocaleString('en');
  return `${all(processors)} processors, ${all(memoryGb)} GB of memory and ${all(diskGb)} GB of disk`;
});

const noInternet = computed(() => inForce.value?.widestNetworkPolicy === 'no_internet');
/** A list saved under a wider policy can still be emptied. */
const mustStayEmpty = computed(
  () => noInternet.value && inForce.value?.limits.addresses.length === 0,
);

function whoSet({ by, at }: Done): string {
  if (by === null) return 'Set by the platform';
  return `Set by ${by}, ${showMoment(at)}`;
}

async function save(): Promise<void> {
  busy.value = true;
  refusal.value = undefined;
  savedAs.value = undefined;
  try {
    const list = addresses.value.split('\n').filter((line) => line.trim() !== '');
    const { number } = await callApi('POST', path, {
      body: { ...numbers.value, addresses: list },
      answer: limitsInForceSchema,
    });
    await readAgain();
    savedAs.value = number;
  } catch (error) {
    refusal.value = reasonOf(error);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AppCard id="experiment-limits" title="Experiment limits">
    <template #aside>The most any experiment may use, in every project</template>
    <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote><LoadingState
      v-else-if="!inForce || !numbers"
    />
    <form v-else class="stack" @submit.prevent="save">
      <div class="fields">
        <FormField
          v-for="limit in numberLimits"
          :key="limit"
          v-slot="{ field }"
          :label="limitNames[limit]"
          :hint="whoSet(inForce.lastSet[limit])"
          ><input v-bind="field" v-model.number="numbers[limit]" type="number" min="1" required
        /></FormField>
      </div>
      <AppNote
        >The largest container times the concurrent trials must fit the machine:
        {{ needed }}.</AppNote
      >
      <FormField class="addresses" :label="limitNames.addresses">
        <template #default="{ field }">
          <textarea
            v-bind="field"
            v-model="addresses"
            class="mono"
            rows="3"
            spellcheck="false"
            :readonly="mustStayEmpty"
          ></textarea>
        </template>
        <template #hint>
          <template v-if="noInternet">
            The list must stay empty: the widest network policy of this platform is No internet.
            WIDEST_NETWORK_POLICY in .env sets it.
          </template>
          <template v-else>The domains an experiment may open, one on each line.</template>
          <span class="set">{{ whoSet(inForce.lastSet.addresses) }}</span>
        </template>
      </FormField>
      <ErrorNote v-if="refusal">{{ refusal }}</ErrorNote>
      <div class="page-actions">
        <button class="button" type="submit" :disabled="busy">Save limits</button>
        <span role="status">
          <template v-if="savedAs">Saved as version {{ savedAs }}</template>
        </span>
      </div>
    </form>
  </AppCard>
</template>

<style scoped>
.fields {
  --field-width: 150px;
}

.addresses {
  max-width: 480px;
}

.set {
  display: block;
}
</style>
