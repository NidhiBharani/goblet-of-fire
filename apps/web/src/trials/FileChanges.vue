<script setup lang="ts">
import type { ChangedFiles } from '@goblet/api/insight';
import CodeBlock from '../ui/CodeBlock.vue';
import { inWords, counted } from '../ui/words';
defineProps<{ changes: ChangedFiles }>();
</script>
<template>
  <p class="muted" v-if="changes.leftOutBy">Files left out by {{ changes.leftOutBy }}</p>
  <p v-else-if="!changes.files.length" class="muted">No changes</p>
  <details v-for="file in changes.files" :key="file.path">
    <summary>
      <span class="mono">{{ file.path }}</span> · {{ inWords(file.change) }}
      <span v-if="file.omitted"> · {{ inWords(file.omitted) }}</span>
      <span v-if="file.sizeBefore !== null"> · Before {{ counted(file.sizeBefore, 'byte') }}</span>
      <span v-if="file.sizeAfter !== null"> · After {{ counted(file.sizeAfter, 'byte') }}</span>
    </summary>
    <template v-if="!file.omitted">
      <template v-if="file.before !== null"
        >Before<CodeBlock :text="file.before" label="Before" wrap
      /></template>
      <template v-if="file.after !== null"
        >After<CodeBlock :text="file.after" label="After" wrap
      /></template>
    </template>
  </details>
</template>
<style scoped>
summary {
  overflow-wrap: anywhere;
  cursor: pointer;
}
</style>
