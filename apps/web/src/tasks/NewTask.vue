<script setup lang="ts">
import { measureNames, privateDraftSchema, type Measure } from '@goblet/api/task';
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';

/** The set owns the first draft as soon as it is created. */
const props = defineProps<{
  base: string;
  sets: { id: string; name: string }[];
  selected: string;
}>();
const emit = defineEmits<{ close: [] }>();
const router = useRouter();
const { run, busy, failure } = useAction();
const key = ref('');
const name = ref('');
const taskSetId = ref(props.selected);
const focus = ref('');
const measures = ref<Measure>('control');
function create() {
  return run(async () => {
    const { taskId } = await callApi('POST', props.base + '/tasks', {
      body: {
        key: key.value,
        name: name.value,
        taskSetId: taskSetId.value,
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
        <FormField v-slot="{ field }" label="Task set"
          ><select v-bind="field" v-model="taskSetId" required>
            <option value="">Choose task set</option>
            <option v-for="a in sets" :key="a.id" :value="a.id">{{ a.name }}</option>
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
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    </form>
    <template #actions="{ close }">
      <button class="button primary" form="new-task" :disabled="busy">Create draft</button
      ><button type="button" class="button" @click="close">Cancel</button>
    </template>
  </ModalDialog>
</template>
