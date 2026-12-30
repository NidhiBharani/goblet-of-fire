<script setup lang="ts">
import type { Plan, Price } from '@goblet/api/plan';
import { ref } from 'vue';
import FormField from '../ui/FormField.vue';

const props = defineProps<{ id: string; name: string; price: Price | undefined }>();
const prices = defineModel<Plan['prices']>({ required: true });
// A partial pair has no price. Keep the entered half while the second field is being edited.
const pair = ref<Partial<Record<keyof Price, number | null | undefined>>>({ ...props.price });
const fields = [
  { key: 'inputUsdPerMillion', label: 'Input, $ per million', empty: 'Unknown' },
  { key: 'cachedInputUsdPerMillion', label: 'Cached input, $ per million', empty: 'Input rate' },
  { key: 'outputUsdPerMillion', label: 'Output, $ per million', empty: 'Unknown' },
] as const;
function update(key: keyof Price, event: Event) {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  pair.value[key] = input.value && input.validity.valid ? input.valueAsNumber : undefined;
  const { inputUsdPerMillion, cachedInputUsdPerMillion, outputUsdPerMillion } = pair.value;
  if (inputUsdPerMillion == null || outputUsdPerMillion == null) {
    const { [props.id]: previous, ...others } = prices.value;
    if (previous) prices.value = others;
  } else
    prices.value[props.id] = {
      inputUsdPerMillion,
      ...(cachedInputUsdPerMillion != null && { cachedInputUsdPerMillion }),
      outputUsdPerMillion,
    };
}
</script>
<template>
  <div class="price" role="group" :aria-label="name">
    <p>
      <b>{{ name }}</b> <span v-if="!price" class="muted">Price unknown</span>
    </p>
    <FormField v-for="{ key, label, empty } in fields" :key="key" v-slot="{ field }" :label>
      <input
        v-bind="field"
        type="number"
        min="0"
        step="any"
        :placeholder="empty"
        :value="pair[key]"
        @input="update(key, $event)"
      />
    </FormField>
  </div>
</template>
<style scoped>
.price {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 160px), 1fr));
  gap: 4px 14px;
}

p {
  grid-column: 1 / -1;
  overflow-wrap: anywhere;
}
</style>
