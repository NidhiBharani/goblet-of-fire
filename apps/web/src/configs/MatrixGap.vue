<script setup lang="ts">
import { computed } from 'vue';
import { useAnswer } from '../api/use-answer';
import { optionPath, optionsSchema, type Field, type Pair } from './options';

/** A cell of the coverage matrix without a config: whether none was made yet, or none can be. */
const props = defineProps<{ pair: Pair; field: Field; value: string }>();
const { data } = useAnswer(() => optionPath(props.pair), optionsSchema);
const unavailable = computed(() => {
  const option = data.value?.[props.field];
  // Off is always possible, and what the harness or model does by itself is no request.
  if (!option || props.value === 'off' || props.value === '') return undefined;
  if (option.allowed && (!option.values || option.values.includes(props.value))) return undefined;
  return option.reason ?? 'Not supported by this harness and model.';
});
</script>

<template>
  <div v-if="unavailable" class="gap">
    Not available
    <p>{{ unavailable }}</p>
  </div>
  <span v-else class="muted">No config</span>
</template>

<style scoped>
.gap {
  padding: 5px 11px;
  border-radius: 6px;
  color: var(--muted);
  background: var(--track);
}
</style>
