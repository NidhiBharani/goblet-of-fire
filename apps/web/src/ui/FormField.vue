<script setup lang="ts">
import { CircleX } from '@lucide/vue';
import { computed, useId } from 'vue';

/**
 * A label above one control, with a hint and what is wrong below it. Bind the slot's `field` to the
 * control: `<input v-bind="field" v-model="name" />`.
 */
const props = defineProps<{
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
}>();
const id = useId();
const field = computed(() => ({
  id,
  'aria-invalid': props.error ? ('true' as const) : undefined,
  'aria-describedby': props.error ? id + '-error' : props.hint ? id + '-hint' : undefined,
}));
</script>

<template>
  <div class="field">
    <label :for="id">{{ label }}</label>
    <slot :field="field" />
    <p v-if="error" :id="id + '-error'" class="error">
      <CircleX :size="13" aria-hidden="true" /> <span>{{ error }}</span>
    </p>
    <p v-if="hint || $slots.hint" :id="id + '-hint'" class="muted">
      <slot name="hint">{{ hint }}</slot>
    </p>
  </div>
</template>

<style scoped>
.error {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 4px;
  color: var(--bad);
}

svg {
  flex: none;
  margin-top: 3px;
}
</style>
