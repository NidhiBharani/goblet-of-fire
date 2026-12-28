<script setup lang="ts">
import type { Plan, Price } from '@goblet/api/plan';
import { ref } from 'vue';
import FormField from '../ui/FormField.vue';

const props = defineProps<{ id: string; name: string; price: Price | undefined }>();
const prices = defineModel<Plan['prices']>({ required: true });
// A partial pair has no price. Keep the entered half while the second field is being edited.
const pair = ref<Partial<Price>>({ ...props.price });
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
  <div class="price" role="group" :aria-label="name">
    <p>
      <b>{{ name }}</b> <span v-if="!price" class="muted">Price unknown</span>
    </p>
    <FormField v-slot="{ field }" label="Input, $ per million">
      <input
        v-bind="field"
        type="number"
        min="0"
        step="any"
        placeholder="Unknown"
        :value="pair.inputUsdPerMillion"
        @input="update('inputUsdPerMillion', $event)"
      />
    </FormField>
    <FormField v-slot="{ field }" label="Output, $ per million">
      <input
        v-bind="field"
        type="number"
        min="0"
        step="any"
        placeholder="Unknown"
        :value="pair.outputUsdPerMillion"
        @input="update('outputUsdPerMillion', $event)"
      />
    </FormField>
  </div>
</template>
<style scoped>
.price {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 14px;
}

p {
  grid-column: 1 / -1;
  overflow-wrap: anywhere;
}
</style>
