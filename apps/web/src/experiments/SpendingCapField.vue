<script setup lang="ts">
import type { SpendingCap } from '@goblet/api/plan';
import { ref, watch } from 'vue';

const cap = defineModel<SpendingCap | null>({ required: true });
const unit = ref(cap.value?.unit ?? 'tokens');
watch(cap, (value) => {
  if (value) unit.value = value.unit;
});
function update(event: Event) {
  const input = event.target;
  if (input instanceof HTMLInputElement) {
    cap.value = input.value ? { unit: unit.value, amount: input.valueAsNumber } : null;
  }
}
</script>

<template>
  <div class="page-actions">
    <select v-model="unit" aria-label="Cap unit" @change="cap = null">
      <option value="tokens">Tokens</option>
      <option value="usd">Dollars</option>
    </select>
    <input
      class="input"
      type="number"
      :aria-label="unit === 'tokens' ? 'Spending cap in tokens' : 'Spending cap in dollars'"
      :min="unit === 'tokens' ? 1 : Number.MIN_VALUE"
      :step="unit === 'tokens' ? 1 : 'any'"
      :value="cap?.amount"
      @input="update"
    />
  </div>
</template>
