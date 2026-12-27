<script setup lang="ts">
import type { ExperimentAnswer } from '@goblet/api/experiment';
import type { SpendingCap } from '@goblet/api/plan';
import { ref, watch } from 'vue';
import CapUsage from './CapUsage.vue';

const props = defineProps<{
  budget: NonNullable<ExperimentAnswer['budget']>;
  mayControl: boolean;
  busy: boolean;
}>();
const emit = defineEmits<{ raise: [cap: SpendingCap] }>();
const amount = ref<number>();
watch(
  () => props.budget.cap?.amount,
  () => {
    amount.value = undefined;
  },
);
function raise() {
  if (amount.value && props.budget.cap)
    emit('raise', { unit: props.budget.cap.unit, amount: amount.value });
}
</script>
<template>
  <section class="card stack" aria-labelledby="budget">
    <h2 id="budget">Budget</h2>
    <CapUsage
      :cap="budget.cap"
      :cost-usd="budget.costUsd"
      :tokens="budget.tokens"
      :share="budget.shareUsed"
    />
    <form v-if="mayControl && budget.cap" class="page-actions" @submit.prevent="raise">
      <label for="new-cap">New cap in {{ budget.cap.unit === 'usd' ? 'dollars' : 'tokens' }}</label>
      <input
        id="new-cap"
        v-model.number="amount"
        class="input"
        type="number"
        required
        :min="budget.cap.amount"
        :step="budget.cap.unit === 'usd' ? 'any' : 1"
      />
      <button class="button" type="submit" :disabled="busy">Update</button>
    </form>
    <p v-if="mayControl" class="muted">
      At the cap, trials already running may finish. Raise the cap above spend to continue.
    </p>
  </section>
</template>
