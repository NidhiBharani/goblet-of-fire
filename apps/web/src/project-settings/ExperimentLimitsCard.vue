<script setup lang="ts">
import LoadingState from '../ui/LoadingState.vue';
import {
  limitNames,
  limitsInForceSchema,
  numberLimits,
  type Done,
} from '@goblet/api/experiment-limits';
import { computed, ref, watch } from 'vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { callApi, reasonOf } from '../api/call-api';
import { useAnswer } from '../api/use-answer';

const path = '/experiment-limits';
const { data: inForce, failure, readAgain } = useAnswer(() => path, limitsInForceSchema);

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
  const when = new Date(at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  return `Set by ${by}, ${when}`;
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
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!inForce" />
  <section v-if="inForce && numbers" class="card" aria-labelledby="experiment-limits">
    <form class="stack" @submit.prevent="save">
      <div>
        <h2 id="experiment-limits">Experiment limits</h2>
        <p class="muted">The most any experiment may use, in every project.</p>
      </div>
      <div class="fields">
        <div v-for="limit in numberLimits" :key="limit" class="field">
          <label :for="limit">{{ limitNames[limit] }}</label>
          <input
            :id="limit"
            v-model.number="numbers[limit]"
            type="number"
            min="1"
            required
            :aria-describedby="`${limit}-set`"
          />
          <p :id="`${limit}-set`" class="muted">{{ whoSet(inForce.lastSet[limit]) }}</p>
        </div>
      </div>
      <p>The largest container times the concurrent trials must fit the machine: {{ needed }}.</p>
      <div class="field addresses">
        <label for="addresses">{{ limitNames.addresses }}</label>
        <textarea
          id="addresses"
          v-model="addresses"
          class="mono"
          rows="3"
          spellcheck="false"
          :readonly="mustStayEmpty"
          aria-describedby="addresses-rule addresses-set"
        ></textarea>
        <p id="addresses-rule" class="muted">
          <template v-if="noInternet">
            The list must stay empty: the widest network policy of this platform is No internet.
            WIDEST_NETWORK_POLICY in .env sets it.
          </template>
          <template v-else>The domains an experiment may open, one on each line.</template>
        </p>
        <p id="addresses-set" class="muted">{{ whoSet(inForce.lastSet.addresses) }}</p>
      </div>
      <ErrorNote v-if="refusal">{{ refusal }}</ErrorNote>
      <div class="page-actions">
        <button class="button primary" type="submit" :disabled="busy">Save limits</button>
        <span role="status">
          <template v-if="savedAs">Saved as version {{ savedAs }}</template>
        </span>
      </div>
    </form>
  </section>
</template>

<style scoped>
.fields {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 10px 14px;
}

.addresses {
  max-width: 480px;
}

textarea {
  display: block;
  width: 100%;
  padding: 6px 10px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  color: inherit;
  font-size: inherit;
  line-height: inherit;
  background: var(--surface);
  resize: vertical;
}

textarea:read-only {
  background: var(--quiet);
}
</style>
