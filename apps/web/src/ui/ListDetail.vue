<script setup lang="ts" generic="Item">
import { Check } from '@lucide/vue';
const props = defineProps<{
  label: string;
  wide?: boolean;
  items: Item[];
  itemKey: (item: Item) => string | number;
  /** None is marked while a new one is made. */
  selected?: Item;
}>();
const emit = defineEmits<{ choose: [item: Item] }>();
const isSelected = (item: Item) =>
  props.selected !== undefined && props.itemKey(item) === props.itemKey(props.selected);
</script>
<template>
  <div class="choices" :class="{ wide }" role="group" :aria-label="label">
    <button
      v-for="item in items"
      :key="itemKey(item)"
      type="button"
      :aria-pressed="isSelected(item)"
      @click="emit('choose', item)"
    >
      <Check v-if="isSelected(item)" :size="14" aria-hidden="true" />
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

.wide {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 400px), 1fr));
}
.wide button {
  flex-wrap: wrap;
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
