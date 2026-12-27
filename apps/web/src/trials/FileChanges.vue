<script setup lang="ts">
import type { ChangedFiles } from '@goblet/api/insight';
import { computed } from 'vue';
import CodeBlock from '../ui/CodeBlock.vue';
import { counted, inWords } from '../ui/words';
import { changedLines } from './changed-lines';
import { omissionWords } from './file-words';

/** The files a trial created, changed and deleted, each opening to what stood in it before and after. */
const props = defineProps<{ changes: ChangedFiles }>();
const size = (bytes: number | null) => (bytes === null ? 'none' : counted(bytes, 'byte'));
const files = computed(() =>
  props.changes.files.map((file) => ({
    ...file,
    marks:
      file.before === null || file.after === null
        ? undefined
        : changedLines(file.before, file.after),
  })),
);
</script>

<template>
  <p v-if="!files.length" class="muted">No changes</p>
  <ul v-else class="rows">
    <li v-for="file in files" :key="file.path">
      <template v-if="file.omitted">
        <span class="mono">{{ file.path }}</span>
        <p class="muted">
          {{ inWords(file.change) }}. {{ omissionWords(file) }}, before {{ size(file.sizeBefore) }}
        </p>
      </template>
      <details v-else>
        <summary>
          <span class="mono">{{ file.path }}</span>{{ ' '
          }}<span class="muted">{{ inWords(file.change) }}</span>
        </summary>
        <div class="stack">
          <div v-if="file.before !== null">
            <span class="muted">Before, {{ size(file.sizeBefore) }}</span>
            <CodeBlock :text="file.before" :marked="file.marks?.[0]" label="Before" wrap />
          </div>
          <div v-if="file.after !== null">
            <span class="muted">After, {{ size(file.sizeAfter) }}</span>
            <CodeBlock :text="file.after" :marked="file.marks?.[1]" label="After" wrap />
          </div>
        </div>
      </details>
    </li>
  </ul>
</template>

<style scoped>
li {
  overflow-wrap: anywhere;
}

li:first-child {
  padding-top: 0;
}

li:last-child {
  padding-bottom: 0;
}

.stack {
  margin-top: 8px;
}
</style>
