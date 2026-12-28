<script setup lang="ts">
import { agentListSchema } from '@goblet/api/agent';
import { measureNames, privateDraftSchema, type Measure } from '@goblet/api/task';
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';

/** Names a task and gives it to an agent. Its content is written in the editor. */
const props = defineProps<{ base: string }>();
const emit = defineEmits<{ close: [] }>();
const router = useRouter();
const {
  data: agents,
  failure: agentError,
  retry,
} = useAnswer(() => props.base + '/agents', agentListSchema);
const { run, busy, failure } = useAction();
const key = ref('');
const name = ref('');
const agentId = ref('');
const focus = ref('');
const measures = ref<Measure>('control');
function create() {
  return run(async () => {
    const { taskId } = await callApi('POST', props.base + '/tasks', {
      body: {
        key: key.value,
        name: name.value,
        agentId: agentId.value,
        tags: { focus: focus.value, measures: measures.value },
      },
      answer: privateDraftSchema,
    });
    await router.push(props.base + '/tasks/' + taskId + '/edit');
  });
}
</script>

<template>
  <ModalDialog title="New task" @close="emit('close')">
    <form id="new-task" class="stack" @submit.prevent="create">
      <div class="fields">
        <FormField v-slot="{ field }" label="Task key"
          ><input
            v-bind="field"
            v-model="key"
            class="mono"
            required
            pattern="[A-Za-z0-9][A-Za-z0-9_\-]{0,99}"
            title="Letters, digits, dashes and underscores"
        /></FormField>
        <FormField v-slot="{ field }" label="Agent"
          ><select v-bind="field" v-model="agentId" required>
            <option value="">Choose agent</option>
            <option v-for="a in agents" :key="a.id" :value="a.id">{{ a.name }}</option>
          </select></FormField
        >
      </div>
      <FormField v-slot="{ field }" label="Name"
        ><input v-bind="field" v-model="name" required
      /></FormField>
      <div class="fields">
        <FormField v-slot="{ field }" label="Focus"
          ><input v-bind="field" v-model="focus" required
        /></FormField>
        <FormField v-slot="{ field }" label="Measures"
          ><select v-bind="field" v-model="measures">
            <option v-for="(label, id) in measureNames" :key="id" :value="id">{{ label }}</option>
          </select></FormField
        >
      </div>
      <ErrorNote v-if="failure || agentError" :retry>{{ failure || agentError }}</ErrorNote>
    </form>
    <template #actions="{ close }">
      <button class="button primary" form="new-task" :disabled="busy">Create draft</button
      ><button type="button" class="button" @click="close">Cancel</button>
    </template>
  </ModalDialog>
</template>
