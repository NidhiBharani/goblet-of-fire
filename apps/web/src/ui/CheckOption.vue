<script setup lang="ts" generic="Value">
/**
 * A checkbox with a name and a note, for choosing several of a few things. Bind `v-model` to a list
 * with `value`, or `checked` and `@change` when choosing one does more than add it.
 */
defineOptions({ inheritAttrs: false });
defineProps<{
  name: string;
  note?: string | undefined;
  value?: Value;
  /** The note stands under the name, for a narrow column. */
  stacked?: boolean;
}>();
const chosen = defineModel<Value[]>();
</script>

<template>
  <label class="option" :class="{ stacked }">
    <input v-if="chosen" v-model="chosen" type="checkbox" :value="value" v-bind="$attrs" />
    <input v-else type="checkbox" v-bind="$attrs" />
    <span
      ><b>{{ name }}</b
      ><span v-if="note" class="muted">{{ ' ' + note }}</span></span
    >
  </label>
</template>

<style scoped>
.option {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  min-height: 30px;
  padding: 4px 11px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface);
  overflow-wrap: anywhere;
  cursor: pointer;
}

.stacked .muted {
  display: block;
}

.option:hover {
  border-color: var(--border-hover);
}

.option:has(:checked) {
  border-color: var(--accent);
  background: var(--accent-bg);
}

.option:has(:disabled) {
  background: var(--quiet);
  cursor: default;
}

@media (max-width: 860px) {
  .option {
    min-height: 44px;
  }
}
</style>
