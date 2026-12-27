<script setup lang="ts">
import type { CheckAnswer } from '@goblet/api/task';
import type { Editor } from './draft';
import FileList from './FileList.vue';

/** What a check looks at and what it expects there. */
defineProps<{ check: CheckAnswer | Editor['checks'][number] }>();

type Check = CheckAnswer | Editor['checks'][number];
function placeOf({ path, pointer, paths }: Check): string {
  return [path, pointer, paths?.join(', ')].filter(Boolean).join(' ');
}
function expectedOf({ type, expected, pattern, command }: Check): string | undefined {
  if (type === 'file_json_equals') return JSON.stringify(expected);
  const value = expected ?? pattern ?? command;
  return typeof value === 'string' || value === undefined ? value : JSON.stringify(value);
}
</script>

<template>
  <div v-if="placeOf(check)" class="mono">{{ placeOf(check) }}</div>
  <div v-if="expectedOf(check) !== undefined" class="mono expected">{{ expectedOf(check) }}</div>
  <FileList v-if="check.test_files" :files="check.test_files" />
</template>

<style scoped>
.mono {
  overflow-wrap: anywhere;
}

.expected {
  white-space: pre-wrap;
}
</style>
