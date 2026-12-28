<script setup lang="ts" generic="Value extends string | number">
import { Check } from '@lucide/vue';

/** One choice out of a few, all in view, for inside a named group. None is pressed when `chosen` is not among them. */
defineProps<{
  choices: { value: Value; name: string }[];
  chosen: Value | undefined;
  /** Names the choice, where nothing around it does. */
  label?: string;
  /** A decision that is still to be made: each choice is a button of its own. */
  decision?: boolean;
}>();
const emit = defineEmits<{ choose: [value: Value] }>();
</script>

<template>
  <div
    class="choices"
    :class="{ decision }"
    :role="label ? 'group' : undefined"
    :aria-label="label"
  >
    <button
      v-for="{ value, name } in choices"
      :key="value"
      type="button"
      :aria-pressed="value === chosen"
      @click="emit('choose', value)"
    >
      <Check v-if="value === chosen" :size="13" aria-hidden="true" />
      {{ name }}
    </button>
  </div>
</template>

<style scoped>
.choices {
  display: inline-flex;
  flex-wrap: wrap;
  width: fit-content;
  gap: 2px;
  padding: 2px;
  border-radius: 6px;
  background: var(--track);
}

button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 26px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 4px;
  color: var(--muted);
  background: transparent;
  font-weight: 500;
  cursor: pointer;
}

button:hover {
  color: var(--text);
}

button:disabled {
  cursor: default;
}

button[aria-pressed='true'] {
  border-color: var(--border-strong);
  color: var(--text);
  background: var(--surface);
  font-weight: 600;
}

.decision {
  gap: 8px;
  padding: 0;
  background: none;
}

.decision > button {
  min-height: 30px;
  border-color: var(--border-strong);
  border-radius: 6px;
  color: var(--text);
  background: var(--surface);
}

.decision > button:hover {
  background: var(--bg);
}

.decision > button[aria-pressed='true'] {
  border-color: var(--accent);
  background: var(--accent-bg);
}

@media (max-width: 860px) {
  .choices > button {
    min-height: 44px;
  }
}
</style>
