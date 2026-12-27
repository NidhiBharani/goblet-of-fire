<script setup lang="ts">
defineProps<{
  minWidth?: number | undefined;
  fixed?: boolean;
  /** Longer than this it scrolls under its own heading, in a box that shows where it ends. */
  maxRows?: number;
}>();
</script>
<template>
  <div class="scroll" :class="{ long: maxRows }" :style="maxRows ? { '--rows': maxRows } : {}">
    <table
      :style="{
        minWidth: minWidth ? String(minWidth) + 'px' : undefined,
        tableLayout: fixed ? 'fixed' : undefined,
      }"
    >
      <slot />
    </table>
  </div>
</template>
<style scoped>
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
