<script setup lang="ts">
import type { StartingFile } from '@goblet/contracts';
defineProps<{ label: string }>();
const files = defineModel<StartingFile[]>({ required: true });
</script>
<template>
  <div class="stack">
    <div class="page-head">
      <h2>{{ label }}</h2>
      <button class="button" @click="files.push({ path: '', content: '' })">Add file</button>
    </div>
    <div v-for="(file, i) in files" :key="i" class="stack">
      <div class="page-actions">
        <input
          v-model="file.path"
          class="input mono"
          :aria-label="label + ' path'"
          placeholder="Workspace path"
        /><button class="button" @click="files.splice(i, 1)">Remove file</button>
      </div>
      <label class="field"
        >{{ label }} content<textarea v-model="file.content" class="mono" rows="3" />
      </label>
    </div>
  </div>
</template>
