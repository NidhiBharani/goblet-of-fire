<script setup lang="ts">
import { shade } from './shade';

/**
 * One cell for each thing, darker the more of its count is reached, such as the trials of each task
 * that ended. Groups stand apart. It only draws, so print the total beside it.
 */
defineProps<{
  groups: { title: string; count: number; total: number }[][];
  colour: string;
}>();
</script>

<template>
  <div class="cells" aria-hidden="true">
    <div v-for="(group, g) in groups" :key="g">
      <i
        v-for="({ title, count, total }, c) in group"
        :key="c"
        :class="{ none: count === 0 }"
        :title="title"
        :style="{
          background: count === 0 ? undefined : shade(colour, 0.2 + (0.8 * count) / total),
        }"
      ></i>
    </div>
  </div>
</template>

<style scoped>
.cells,
.cells > div {
  display: flex;
  flex-wrap: wrap;
}

.cells {
  gap: 6px 12px;
}

.cells > div {
  gap: 2px;
}

i {
  width: 21px;
  height: 21px;
  border-radius: 3px;
}

.none {
  border: 1px solid var(--border);
  background: var(--quiet);
}
</style>
