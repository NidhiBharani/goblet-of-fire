<script setup lang="ts">
/** The trials of one task that passed, out of those scored, a square for each. Print both beside it. */
defineProps<{ passed: number; scored: number; colour: string }>();
/** More than this and the squares are no longer counted at a glance. */
const MOST = 10;
</script>

<template>
  <span v-if="scored <= MOST" aria-hidden="true"
    ><i
      v-for="trial in scored"
      :key="trial"
      :style="{ background: trial <= passed ? colour : undefined }"
    ></i
  ></span>
</template>

<style scoped>
span {
  display: inline-flex;
  gap: 2px;
  margin-right: 8px;
  vertical-align: -1px;
}

i {
  width: 11px;
  height: 11px;
  border-radius: 2px;
  background: var(--track);
}
</style>
