<script setup lang="ts">
/** The parts of a whole as one low bar, such as trials by where they are. Print each part beside it. */
defineProps<{ parts: { name: string; count: number; colour: string }[] }>();
</script>

<template>
  <div aria-hidden="true">
    <template v-for="{ name, count, colour } in parts" :key="name">
      <i v-if="count > 0" :style="{ flexGrow: count, background: colour }"></i>
    </template>
  </div>
</template>

<style scoped>
div {
  display: flex;
  gap: 2px;
  height: 8px;
}

/* A part of one in hundreds can still be seen. */
i {
  min-width: 4px;
  border-radius: 2px;
}
</style>
