<script setup lang="ts">
import { X } from '@lucide/vue';
</script>

<template>
  <div class="note" role="alert">
    <X :size="14" :stroke-width="2" aria-hidden="true" />
    <div><slot /></div>
  </div>
</template>

<style scoped>
.note {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 12px;
  border: 1px solid var(--bad-line);
  border-radius: 6px;
  background: var(--bad-surface);
}

.note svg {
  flex: none;
  margin-top: 2.5px;
  color: var(--bad);
}
</style>
