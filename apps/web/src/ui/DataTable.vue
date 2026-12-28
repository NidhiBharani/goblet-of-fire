<script setup lang="ts">
import { MoveHorizontal } from '@lucide/vue';
import { computed, useTemplateRef } from 'vue';
import { useSideways } from './use-sideways';

defineProps<{
  minWidth?: number | undefined;
  fixed?: boolean;
  /** Longer than this it scrolls under its own heading, in a box that shows where it ends. */
  maxRows?: number;
}>();
const box = useTemplateRef<HTMLElement>('box');
const { left, right } = useSideways(box);
/** The box often ends where a column does, and then nothing else shows that there are more. */
const wider = computed(() => left.value || right.value);
</script>
<template>
  <div class="table">
    <p v-if="wider" class="muted more screen-only" aria-hidden="true">
      <MoveHorizontal :size="14" /> Scroll sideways for all columns
    </p>
    <div
      ref="box"
      class="scroll"
      :class="{ long: maxRows }"
      :style="maxRows ? { '--rows': maxRows } : {}"
    >
      <table
        :style="{
          minWidth: minWidth ? String(minWidth) + 'px' : undefined,
          tableLayout: fixed ? 'fixed' : undefined,
        }"
      >
        <slot />
      </table>
    </div>
  </div>
</template>
<style scoped>
/* A height that a page sets on the part holds for the box that scrolls. */
.table {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.scroll {
  min-height: 0;
}

.more {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
}

/* Room for the outline of a focused link in the first or last column, which the box would cut off. */
.scroll:not(.long) {
  margin-inline: -4px;
  padding-inline: 4px;
}

/* As high as its heading and whole rows, so that none is cut in half. Rows have `--lines` lines. */
.long {
  max-height: calc(1.45em + 16px + var(--rows) * (var(--lines, 1) * 1.45em + 15px));
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 6px;
}

.long :deep(thead th) {
  position: sticky;
  z-index: 1;
  top: 0;
  padding-top: 7px;
  padding-bottom: 7px;
  background: var(--quiet);
}

.long :deep(:is(th, td):first-child) {
  padding-left: 10px;
}

.long :deep(:is(th, td):last-child) {
  padding-right: 10px;
}
</style>
