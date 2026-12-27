<script setup lang="ts">
import { privateDraftSchema } from '@goblet/api/task';
import { ref } from 'vue';
import { callApi, Refusal } from '../api/call-api';
import { useAction } from '../api/use-action';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FileButton from '../ui/FileButton.vue';
import { counted } from '../ui/words';
import { chosenFiles, droppedFiles, nameOf, type ImportFile } from './import-files';

const props = defineProps<{ base: string }>();
const emit = defineEmits<{ imported: [] }>();
const { run, busy, failure, notice } = useAction();
const refused = ref<{ name: string; problems: NonNullable<Refusal['problems']> }>();
const over = ref(false);

/** Without files it imports the sample tasks that came with the platform. */
async function send(files?: ImportFile[]): Promise<string | undefined> {
  refused.value = undefined;
  const body = new FormData();
  for (const [path, file] of files ?? []) body.append(path, file);
  try {
    const drafts = await callApi('POST', props.base + '/task-imports' + (files ? '' : '/shipped'), {
      body: files ? body : undefined,
      answer: privateDraftSchema.array(),
      limitMs: 60000,
    });
    emit('imported');
    return counted(drafts.length, 'draft') + ' imported.';
  } catch (error) {
    if (!(error instanceof Refusal && error.problems)) throw error;
    refused.value = {
      name: files ? nameOf(files) : 'The sample tasks',
      problems: error.problems,
    };
    return undefined;
  }
}
function choose(files: File[]) {
  return run(() => send(chosenFiles(files)));
}
function drop({ dataTransfer }: DragEvent) {
  over.value = false;
  if (!dataTransfer) return;
  const dropped = droppedFiles(dataTransfer);
  return run(async () => {
    const files = await dropped;
    return files.length ? send(files) : undefined;
  });
}
</script>

<template>
  <AppCard title="Import tasks">
    <div
      class="drop stack"
      :class="{ over }"
      @dragover.prevent="over = true"
      @dragleave="over = false"
      @drop.prevent="drop"
    >
      <p>
        Drop a folder or ZIP with the prompt, starting files, graders, reference solution, limits
        and tags.
      </p>
      <div class="page-actions">
        <FileButton
          label="Choose folder"
          webkitdirectory
          multiple
          :disabled="busy"
          @choose="choose"
        />
        <FileButton label="Choose ZIP" accept=".zip" :disabled="busy" @choose="choose" />
      </div>
    </div>
    <template v-if="refused">
      <ErrorNote
        ><b>{{ refused.name }} was not imported.</b>
        {{ counted(refused.problems.length, 'error') }}, nothing was saved.</ErrorNote
      >
      <ul class="rows">
        <li v-for="({ file, field, message }, i) in refused.problems" :key="i">
          <span class="mono">{{ file }} · {{ field }}</span>
          <p class="muted">{{ message }}</p>
        </li>
      </ul>
    </template>
    <ActionNote :failure :notice />
    <p class="muted">An import replaces your private draft of a task with the same key.</p>
    <button class="link" :disabled="busy" @click="run(() => send())">Import sample tasks</button>
  </AppCard>
</template>

<style scoped>
.drop {
  padding: 10px 12px;
  border: 1px dashed var(--rule);
  border-radius: 6px;
  background: var(--quiet);
}

.over {
  border-color: var(--accent);
  background: var(--accent-bg);
}

li {
  overflow-wrap: anywhere;
}
</style>
