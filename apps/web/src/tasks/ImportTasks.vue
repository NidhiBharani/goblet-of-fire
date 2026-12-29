<script setup lang="ts">
import { importPreviewSchema, privateDraftSchema, taskSetSchema } from '@goblet/api/task';
import { computed, ref, shallowRef, watch } from 'vue';
import { z } from 'zod';
import { useAnswer } from '../api/use-answer';
import { callApi, Refusal } from '../api/call-api';
import { useAction } from '../api/use-action';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FileButton from '../ui/FileButton.vue';
import FormField from '../ui/FormField.vue';
import { counted } from '../ui/words';
import { chosenFiles, droppedFiles, nameOf, type ImportFile } from './import-files';

const props = defineProps<{ base: string; mayViewAnswers: boolean }>();
const emit = defineEmits<{ imported: [] }>();
const { run, busy, failure, notice } = useAction();
const exportIssue = ref<string>();
const refused = ref<{ name: string; problems: NonNullable<Refusal['problems']> }>();
const over = ref(false);

const {
  data: sets,
  failure: setFailure,
  retry,
} = useAnswer(() => props.base + '/task-sets', taskSetSchema.array());
const taskSetId = ref('');
const destination = computed(() => sets.value?.find((set) => set.id === taskSetId.value));
const disabled = computed(() => busy.value || !destination.value);
const pending = shallowRef<{
  preview: ReturnType<typeof importPreviewSchema.parse>;
  files: ImportFile[] | undefined;
}>();

watch(
  () => props.base,
  () => {
    taskSetId.value = '';
  },
);
watch(taskSetId, () => {
  pending.value = undefined;
  exportIssue.value = undefined;
  refused.value = undefined;
  notice.value = undefined;
  failure.value = undefined;
});

async function download() {
  const set = destination.value;
  if (!set) return;
  exportIssue.value = undefined;
  const response = await fetch('/api' + props.base + '/task-imports/workbook?taskSetId=' + set.id);
  if (!response.ok) {
    const error = z
      .object({ problems: z.array(z.object({ file: z.string(), message: z.string() })) })
      .safeParse(await response.json().catch(() => null)).data?.problems[0];
    exportIssue.value = error
      ? error.file + ' · ' + error.message
      : 'Could not download the workbook.';
    return;
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await response.blob());
  link.download = 'tasks.xlsx';
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(link.href);
  }, 1000);
}

/** A second request confirms the preview with the same files and destination. */
async function send(files?: ImportFile[], token?: string): Promise<string | undefined> {
  const set = destination.value;
  if (!set) return;
  refused.value = undefined;
  exportIssue.value = undefined;
  pending.value = undefined;
  const body = new FormData();
  for (const [path, file] of files ?? []) body.append(path, file);
  const path = props.base + '/task-imports' + (files ? '' : '/shipped') + '?taskSetId=' + set.id;
  const options = { body: files ? body : undefined, limitMs: 60000 };
  try {
    if (!token) {
      const preview = await callApi('POST', path, { ...options, answer: importPreviewSchema });
      if (preview.taskSetId === taskSetId.value) pending.value = { preview, files };
      return;
    }
    const drafts = await callApi('POST', path + '&confirm=' + token, {
      ...options,
      answer: privateDraftSchema.array(),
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
function confirmImport() {
  const request = pending.value;
  if (request) return run(() => send(request.files, request.preview.token));
}
function choose(files: File[]) {
  return run(() => send(chosenFiles(files)));
}
function drop({ dataTransfer }: DragEvent) {
  over.value = false;
  if (disabled.value || !dataTransfer) return;
  const dropped = droppedFiles(dataTransfer);
  return run(async () => {
    const files = await dropped;
    return files.length ? send(files) : undefined;
  });
}
</script>

<template>
  <AppCard title="Import tasks">
    <ErrorNote v-if="setFailure" what="Task sets" :retry>{{ setFailure }}</ErrorNote>
    <FormField v-slot="{ field }" label="Destination set">
      <select v-bind="field" v-model="taskSetId" :disabled="busy || !sets">
        <option disabled value="">Choose a set</option>
        <option v-for="set in sets" :key="set.id" :value="set.id">{{ set.name }}</option>
      </select>
    </FormField>
    <template v-if="mayViewAnswers">
      <div class="page-actions">
        <button class="button" :disabled @click="run(download)">Download Excel</button>
      </div>
      <p class="muted">
        The workbook includes your drafts or the latest saved versions, with reference answers. Keep
        all four sheets and their headings.
      </p>
      <ErrorNote v-if="exportIssue">{{ exportIssue }}</ErrorNote>
    </template>
    <div
      class="drop stack"
      :class="{ over }"
      @dragover.prevent="over = !disabled"
      @dragleave="over = false"
      @drop.prevent="drop"
    >
      <p>Drop an Excel workbook (.xlsx), task folder or ZIP to preview draft changes.</p>
      <div class="page-actions">
        <FileButton label="Choose Excel" accept=".xlsx" :disabled @choose="choose" />
        <FileButton label="Choose folder" webkitdirectory multiple :disabled @choose="choose" />
        <FileButton label="Choose ZIP" accept=".zip" :disabled @choose="choose" />
      </div>
    </div>
    <button v-if="mayViewAnswers" class="link" :disabled @click="run(() => send())">
      Preview sample tasks
    </button>
    <template v-if="pending">
      <p>
        <b>Import preview · {{ destination?.name }}</b>
      </p>
      <ul class="rows preview" tabindex="0" aria-label="Draft changes">
        <li v-for="item in pending.preview.items" :key="item.key">
          <span class="mono">{{ item.key }}</span> · {{ item.name }}
          <p class="muted">
            {{
              item.action === 'create'
                ? 'Create task'
                : item.hasDraft
                  ? 'Replace my draft'
                  : 'Start my draft'
            }}
          </p>
        </li>
      </ul>
      <p class="muted">Only your drafts in this set change. Saved versions stay unchanged.</p>
      <div class="page-actions">
        <button class="button primary" :disabled @click="confirmImport">Confirm import</button>
        <button class="button" @click="pending = undefined">Cancel import</button>
      </div>
    </template>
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

.preview {
  max-height: 18rem;
  overflow-y: auto;
}

li {
  overflow-wrap: anywhere;
}
</style>
