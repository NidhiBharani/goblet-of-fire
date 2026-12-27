<script setup lang="ts">
import type { StartingFile } from '@goblet/contracts';
import { X } from '@lucide/vue';
import FormField from '../ui/FormField.vue';

/** Files written by hand: each a path in the workspace and what it holds. */
defineProps<{ label: string }>();
const files = defineModel<StartingFile[]>({ required: true });
</script>
<template>
  <div class="stack">
    <div class="split">
      <h3>{{ label }}</h3>
      <button class="button" @click="files.push({ path: '', content: '' })">Add file</button>
    </div>
    <div v-for="(file, i) in files" :key="i" class="stack">
      <div class="path">
        <input
          v-model="file.path"
          class="mono"
          :aria-label="label + ' path'"
          placeholder="Workspace path"
        /><button
          class="button"
          :aria-label="'Remove ' + (file.path || 'file')"
          title="Remove file"
          @click="files.splice(i, 1)"
        >
          <X :size="14" aria-hidden="true" />
        </button>
      </div>
      <FormField v-slot="{ field }" :label="label + ' content'">
        <textarea v-bind="field" v-model="file.content" class="mono" rows="3" />
      </FormField>
    </div>
  </div>
</template>

<style scoped>
.path {
  display: flex;
  gap: 8px;
}

.path input {
  flex: 1;
  min-width: 0;
}

.path .button {
  padding: 0 8px;
}
</style>
