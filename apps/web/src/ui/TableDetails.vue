<script setup lang="ts">
/** Keep a short list inline. Reveal longer lists on demand without stretching the whole table. */
defineProps<{ fold: boolean; summary: string }>();
</script>

<template>
  <details v-if="fold" class="cell-details">
    <summary>{{ summary }}</summary>
    <div class="items"><slot /></div>
  </details>
  <slot v-else />
</template>

<style scoped>
.cell-details {
  overflow-wrap: anywhere;
  white-space: normal;
}
summary {
  color: var(--accent);
}
.items {
  margin-top: 6px;
}
@media screen {
  .items {
    max-height: 14rem;
    overflow: auto;
    overscroll-behavior: contain;
  }
}
@media print {
  details::details-content {
    content-visibility: visible;
  }
}
</style>
