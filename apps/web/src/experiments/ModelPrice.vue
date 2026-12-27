<script setup lang="ts">
import type { Plan, Price } from '@goblet/api/plan';
import { ref } from 'vue';

const props = defineProps<{ id: string; name: string }>();
const prices = defineModel<Plan['prices']>({ required: true });
// A partial pair has no price. Keep the entered half while the second field is being edited.
const pair = ref<Partial<Price>>({ ...prices.value[props.id] });
function update(key: keyof Price, event: Event) {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  if (input.value && input.validity.valid) pair.value[key] = input.valueAsNumber;
  else if (key === 'inputUsdPerMillion') delete pair.value.inputUsdPerMillion;
  else delete pair.value.outputUsdPerMillion;
  const { inputUsdPerMillion, outputUsdPerMillion } = pair.value;
  if (inputUsdPerMillion === undefined || outputUsdPerMillion === undefined) {
    const { [props.id]: previous, ...others } = prices.value;
    if (previous) prices.value = others;
  } else prices.value[props.id] = { inputUsdPerMillion, outputUsdPerMillion };
}
</script>
<template>
  <div class="page-actions" role="group" :aria-label="name">
    <b>{{ name }}</b>
    <label
      >Input
      <input
        class="input"
        type="number"
        min="0"
        step="any"
        placeholder="Unknown"
        :value="pair.inputUsdPerMillion"
        @input="update('inputUsdPerMillion', $event)"
    /></label>
    <label
      >Output
      <input
        class="input"
        type="number"
        min="0"
        step="any"
        placeholder="Unknown"
        :value="pair.outputUsdPerMillion"
        @input="update('outputUsdPerMillion', $event)"
    /></label>
    <span v-if="!prices[id]" class="muted">Price unknown</span>
  </div>
</template>
<style scoped>
input {
  width: 108px;
}
</style>
