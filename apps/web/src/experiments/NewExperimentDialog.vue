<script setup lang="ts">
import { LONGEST_NAME, madeExperimentSchema } from '@goblet/api/experiment';
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';

/** Names a new draft and opens its plan. */
const props = defineProps<{ projectId: string }>();
const emit = defineEmits<{ close: [] }>();
const router = useRouter();
import SetupPicker from './SetupPicker.vue';
import { useUnsavedDrafts } from './unsaved-drafts';
const drafts = useUnsavedDrafts();
const savedSetupId = ref('');
const name = ref('');
const { run, busy, failure } = useAction();

function create() {
  return run(async () => {
    const { projectId } = props;
    const { id, notMatched } = await callApi('POST', `/projects/${projectId}/experiments`, {
      body: { name: name.value, savedSetupId: savedSetupId.value || undefined },
      answer: madeExperimentSchema,
    });
    if (notMatched?.length) drafts.unmatched.set(id, notMatched);
    await router.push({ name: 'experiment-plan', params: { projectId, experimentId: id } });
  });
}
</script>

<template>
  <ModalDialog v-slot="{ close }" title="New experiment" @close="emit('close')">
    <form class="stack" @submit.prevent="create">
      <SetupPicker v-model="savedSetupId" :project-id />
      <FormField
        v-slot="{ field }"
        label="Name"
        hint="It starts as a draft, which costs nothing. The plan can rename it."
      >
        <input
          v-bind="field"
          v-model="name"
          required
          :maxlength="LONGEST_NAME"
          autocomplete="off"
        />
      </FormField>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <div class="page-actions">
        <button class="button primary" type="submit" :disabled="busy">Create draft</button>
        <button class="button" type="button" @click="close()">Cancel</button>
      </div>
    </form>
  </ModalDialog>
</template>
