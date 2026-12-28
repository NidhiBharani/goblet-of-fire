<script setup lang="ts" generic="Value extends string | number">
import { Check, LockKeyhole } from '@lucide/vue';

/**
 * One choice out of a few that each need a line of explanation. A locked one says why. Where more than
 * one can be chosen, each option says itself whether it is `pressed`.
 */
defineProps<{
  label: string;
  options: {
    value: Value;
    name: string;
    text?: string;
    locked?: string | undefined;
    pressed?: boolean;
  }[];
  chosen?: Value | undefined;
  disabled?: boolean;
}>();
const emit = defineEmits<{ choose: [value: Value] }>();
</script>

<template>
  <div class="options" role="group" :aria-label="label">
    <button
      v-for="{ value, name, text, locked, pressed = value === chosen } in options"
      :key="value"
      type="button"
      :aria-pressed="pressed"
      :disabled="disabled || !!locked"
      @click="emit('choose', value)"
    >
      <b>
        <Check v-if="pressed" :size="13" aria-hidden="true" />
        <LockKeyhole v-else-if="locked" :size="13" aria-hidden="true" />
        {{ name }}
      </b>
      <span v-if="locked || text" class="muted">{{ locked ?? text }}</span>
    </button>
  </div>
</template>

<style scoped>
.options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(var(--option-width, 170px), 100%), 1fr));
  gap: 8px;
}

button {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 48px;
  padding: 5px 12px 6px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface);
  text-align: left;
  cursor: pointer;
}

button:hover {
  border-color: var(--border-hover);
}

button[aria-pressed='true'] {
  border-color: var(--accent);
  background: var(--accent-bg);
}

button:disabled {
  cursor: not-allowed;
}

button:disabled:not([aria-pressed='true']) {
  border-color: var(--border);
  color: var(--muted);
  background: var(--track);
}

b {
  display: flex;
  align-items: center;
  gap: 6px;
}
</style>
