<script setup lang="ts">
import type { StartingFile } from '@goblet/contracts';
import CodeBlock from '../ui/CodeBlock.vue';

/** Files by name, each opened to read what it holds. */
defineProps<{ files: StartingFile[]; open?: boolean }>();
</script>

<template>
  <details v-for="file in files" :key="file.path" :open="open">
    <summary class="mono">{{ file.path }}</summary>
    <CodeBlock :text="file.content" :label="file.path" wrap />
  </details>
</template>

<style scoped>
summary {
  overflow-wrap: anywhere;
}

pre {
  margin-top: 6px;
}
</style>
