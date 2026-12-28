<script setup lang="ts">
/** `cards` holds the place of the cards to come, by their heights, so that a long page does not jump. */
defineProps<{ cards?: number[] }>();
</script>

<template>
  <p class="muted" role="status"><slot>Loading…</slot></p>
  <div
    v-for="(height, i) in cards"
    :key="i"
    class="card"
    :style="{ height: `${String(height)}px` }"
    aria-hidden="true"
  >
    <i></i><i></i>
  </div>
</template>

<style scoped>
i {
  display: block;
  width: 30%;
  height: 12px;
  border-radius: 4px;
  background: var(--track);
}

i + i {
  width: 55%;
  margin-top: 10px;
}
</style>
