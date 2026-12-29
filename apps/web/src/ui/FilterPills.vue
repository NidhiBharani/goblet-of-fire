<script setup lang="ts" generic="Value extends string | number | undefined">
import { Check } from '@lucide/vue';
import { useId } from 'vue';
defineProps<{
  label: string;
  choices: { id: Value; name: string; count?: number; pressed: boolean }[];
}>();
const emit = defineEmits<{ choose: [id: Value] }>();
const labelId = useId();
const all = Symbol('all');
</script>
<template>
  <div class="filter" role="group" :aria-labelledby="labelId">
    <span :id="labelId" class="muted">{{ label }}</span>
    <div class="pills">
      <button
        v-for="{ id, name, count, pressed } in choices"
        :key="id ?? all"
        type="button"
        :class="{ counted: count !== undefined }"
        :aria-pressed="pressed"
        @click="emit('choose', id)"
      >
        <Check v-if="pressed" :size="14" aria-hidden="true" />
        {{ name }} <span v-if="count !== undefined" class="count">{{ count }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.filter {
  --pill-height: 28px;

  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-width: 0;
}

/* Level with the first row of pills, whatever stands first in them. */
.muted {
  flex: none;
  line-height: var(--pill-height);
  min-width: var(--label-width, 0);
}

/* Pills that wrap stay in their own column beside the label. */
.pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

button {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: var(--pill-height);
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  max-width: 100%;
  font-weight: 500;
  text-align: left;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.counted {
  padding: 0 4px 0 10px;
}

button:hover {
  background: var(--quiet);
  border-color: var(--border-strong);
}

button[aria-pressed='true'] {
  color: var(--on-accent);
  background: var(--accent);
  border-color: var(--accent);
}

.count {
  flex: none;
  min-width: 20px;
  padding: 0 6px;
  border-radius: 999px;
  color: var(--text);
  background: var(--track);
  font-weight: 600;
  line-height: 20px;
  text-align: center;
}

button[aria-pressed='true'] .count {
  color: var(--accent);
  background: var(--surface);
}

@media (max-width: 860px) {
  .filter {
    --pill-height: 44px;
  }

  button {
    padding: 0 12px 0 14px;
  }
}
</style>
