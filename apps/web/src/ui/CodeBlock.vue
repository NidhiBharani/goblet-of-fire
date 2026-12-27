<script setup lang="ts">
/** Code, a command or a file as it is. Long lines scroll, or wrap when `wrap` is set. */
defineProps<{ text: string; label?: string; wrap?: boolean }>();
</script>

<template>
  <pre class="mono" :class="{ wrap }" tabindex="0" :aria-label="label">{{ text }}</pre>
</template>

<style scoped>
pre {
  max-height: var(--code-height, 420px);
  margin: 0;
  padding: 10px 12px;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  line-height: 1.55;
}

.wrap {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
</style>
