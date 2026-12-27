<script setup lang="ts" generic="Item">
import { Check } from '@lucide/vue';
defineProps<{
  label: string;
  items: Item[];
  itemKey: (item: Item) => string | number;
  selected: Item;
}>();
const emit = defineEmits<{ choose: [item: Item] }>();
</script>
<template>
  <div class="choices" role="group" :aria-label="label">
    <button
      v-for="item in items"
      :key="itemKey(item)"
      type="button"
      :aria-pressed="itemKey(item) === itemKey(selected)"
      @click="emit('choose', item)"
    >
      <Check v-if="itemKey(item) === itemKey(selected)" :size="14" aria-hidden="true" />
      <slot name="item" :item />
    </button>
  </div>
  <slot :item="selected" />
</template>
<style scoped>
.choices {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 8px;
}

button {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  min-height: 40px;
  padding: 4px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  text-align: left;
  cursor: pointer;
}

button:hover {
  border-color: var(--border-strong);
}

button[aria-pressed='true'] {
  border-color: var(--accent);
  background: var(--accent-bg);
}

@media (max-width: 860px) {
  button {
    min-height: 44px;
  }
}
</style>
