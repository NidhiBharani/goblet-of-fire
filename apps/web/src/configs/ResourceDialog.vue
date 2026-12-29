<script setup lang="ts">
import { seedMemorySchema, skillSchema, type SkillAnswer } from '@goblet/api/profile';
import { ref } from 'vue';
import { callApi } from '../api/call-api';
import { queryClient } from '../api/query-client';
import { useAction } from '../api/use-action';
import { saveVersion, SavedFirst } from '../profiles/version-drafts';
import ActionNote from '../ui/ActionNote.vue';
import FileButton from '../ui/FileButton.vue';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import type { Resource } from './resources';

const props = defineProps<{
  projectId: string;
  kind: 'skill' | 'seed memory';
  source?: Resource | undefined;
}>();
const emit = defineEmits<{ close: []; saved: [version: Resource] }>();
const { busy, failure, run } = useAction();
const name = ref(props.source?.name ?? '');
const text = ref(props.source && 'text' in props.source ? props.source.text : '');
const reason = ref('');
const files = ref<SkillAnswer['files']>(
  props.source && 'files' in props.source ? props.source.files.map((f) => ({ ...f })) : [],
);
const root = '/projects/' + props.projectId;
function upload(selected: File[]) {
  return run(async () => {
    if (props.kind === 'skill')
      files.value = await Promise.all(
        selected.map(async (file) => ({
          path: file.webkitRelativePath.split('/').slice(1).join('/') || file.name,
          content: await file.text(),
        })),
      );
    else if (selected[0]) text.value = await selected[0].text();
  });
}
const base = props.source && { versionId: props.source.versionId, seen: props.source.versionId };
const conflict = ref(false);
function persist() {
  if (props.kind === 'skill') {
    const body = { files: files.value, reason: reason.value };
    return base
      ? saveVersion(root, 'skill', base, { files: files.value }, reason.value, skillSchema)
      : callApi('POST', root + '/skills', { body, answer: skillSchema });
  }
  const body = { name: name.value, text: text.value, reason: reason.value };
  return base
    ? saveVersion(root, 'seed_memory', base, { text: text.value }, reason.value, seedMemorySchema)
    : callApi('POST', root + '/seed-memories', { body, answer: seedMemorySchema });
}
function save() {
  return run(async () => {
    try {
      const version = await persist();
      const path = props.kind === 'skill' ? '/skill-versions' : '/seed-memory-versions';
      await queryClient.invalidateQueries({ queryKey: ['answer', root + path] });
      emit('saved', version);
    } catch (error) {
      if (base && error instanceof SavedFirst) {
        base.seen = error.versionId;
        conflict.value = true;
        return;
      }
      throw error;
    }
  });
}
</script>
<template>
  <Teleport to="body">
    <ModalDialog
      :title="source ? source.name + ' · Version ' + source.number : 'New ' + kind"
      @close="emit('close')"
    >
      <slot />
      <p class="muted">
        Saving adds a reusable version to this project and selects it in the editor. Saved harness
        configs keep their current versions.
      </p>
      <template v-if="kind === 'skill'">
        <div class="toolbar">
          <FileButton
            label="Upload skill folder"
            webkitdirectory
            multiple
            :disabled="busy"
            @choose="upload"
          />
          <span v-if="files.length">{{ files.map((f) => f.path).join(', ') }}</span>
        </div>
        <FormField v-for="file in files" :key="file.path" v-slot="{ field }" :label="file.path">
          <textarea v-bind="field" v-model="file.content" rows="5" />
        </FormField>
        <p class="muted">Select a folder containing SKILL.md and any supporting text files.</p>
      </template>
      <template v-else>
        <FormField v-if="!source" v-slot="{ field }" label="Seed memory name"
          ><input v-bind="field" v-model.trim="name" required
        /></FormField>
        <FormField v-slot="{ field }" label="Memory text">
          <textarea v-bind="field" v-model="text" rows="5" required />
        </FormField>
        <div class="toolbar">
          <FileButton
            label="Upload seed memory"
            accept="text/*,.md,.txt"
            :disabled="busy"
            @choose="upload"
          />
        </div>
      </template>
      <FormField v-slot="{ field }" label="Resource change note"
        ><input v-bind="field" v-model.trim="reason" maxlength="500" required
      /></FormField>
      <ActionNote :failure />
      <p v-if="conflict" role="alert">
        A newer version exists. Confirm to save these changes as another version or cancel to review
        the latest.
      </p>
      <template #actions="{ close }">
        <button type="button" class="button" :disabled="busy" @click="close">Cancel</button>
        <button
          type="button"
          class="button primary"
          :disabled="busy || !reason || (kind === 'skill' ? !files.length : !name || !text.trim())"
          @click="save"
        >
          {{ conflict ? 'Confirm new version' : 'Save ' + kind }}
        </button>
      </template>
    </ModalDialog>
  </Teleport>
</template>
