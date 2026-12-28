<script setup lang="ts">
import { CircleX, LockKeyhole } from '@lucide/vue';
import { computed, useId, useSlots } from 'vue';

/**
 * A label above one control, with a hint and what is wrong below it. Bind the slot's `field` to the
 * control: `<input v-bind="field" v-model="name" />`. `locked` is why the control cannot be used; it
 * takes the place of the hint, and the control in the slot is disabled. `action` holds what sends this
 * one control, beside it.
 */
const props = defineProps<{
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  locked?: string | undefined;
}>();
const id = useId();
const slots = useSlots();
const field = computed(() => ({
  id,
  'aria-invalid': props.error ? ('true' as const) : undefined,
  'aria-describedby':
    [props.error && id + '-error', (props.hint || props.locked || slots['hint']) && id + '-hint']
      .filter(Boolean)
      .join(' ') || undefined,
}));
</script>

<template>
  <div class="field">
    <label :for="id">{{ label }}</label>
    <div v-if="$slots.action" class="line"><slot :field="field" /><slot name="action" /></div>
    <slot v-else :field="field" />
    <p v-if="error" :id="id + '-error'" class="error">
      <CircleX :size="13" aria-hidden="true" /> <span>{{ error }}</span>
    </p>
    <p v-if="locked" :id="id + '-hint'" class="muted locked">
      <LockKeyhole :size="13" aria-hidden="true" /> <span>{{ locked }}</span>
    </p>
    <p v-else-if="hint || $slots.hint" :id="id + '-hint'" class="muted">
      <slot name="hint">{{ hint }}</slot>
    </p>
  </div>
</template>

<style scoped>
.line {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  max-width: 420px;
}

.line > :slotted(:is(input, select)) {
  flex: 1 1 130px;
  min-width: 0;
}

.error,
.locked {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}

.error {
  margin-top: 4px;
  color: var(--bad);
}

svg {
  flex: none;
  margin-top: 3px;
}
</style>
