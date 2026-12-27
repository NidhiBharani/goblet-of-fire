<script setup lang="ts">
import FormField from '../ui/FormField.vue';
import AppNote from '../ui/AppNote.vue';
import { agentListSchema } from '@goblet/api/agent';
import { measureNames, privateDraftSchema, type Measure } from '@goblet/api/task';
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { callApi, Refusal } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import ModalDialog from '../ui/ModalDialog.vue';
const props = defineProps<{ base: string }>();
const emit = defineEmits<{ imported: [] }>();
const router = useRouter();
const { data: agents, failure: agentError } = useAnswer(
  () => props.base + '/agents',
  agentListSchema,
);
const { run, busy, failure, notice } = useAction();
const open = ref(false),
  key = ref(''),
  name = ref(''),
  agentId = ref(''),
  focus = ref(''),
  measures = ref<Measure>('control');
const problems = ref<Refusal['problems']>();
function create() {
  return run(async () => {
    const draft = await callApi('POST', props.base + '/tasks', {
      body: {
        key: key.value,
        name: name.value,
        agentId: agentId.value,
        tags: { focus: focus.value, measures: measures.value },
      },
      answer: privateDraftSchema,
    });
    await router.push(props.base + '/tasks/' + draft.taskId + '/edit');
  });
}
function upload(event?: Event) {
  const input = event?.target;
  const body = new FormData();
  if (input instanceof HTMLInputElement) {
    if (!input.files?.length) return;
    for (const file of Array.from(input.files)) body.append(file.webkitRelativePath || 'zip', file);
    input.value = '';
  }
  return run(async () => {
    problems.value = undefined;
    try {
      const drafts = await callApi(
        'POST',
        props.base + '/task-imports' + (event ? '' : '/shipped'),
        { body: event ? body : undefined, answer: privateDraftSchema.array(), limitMs: 60000 },
      );
      emit('imported');
      return String(drafts.length) + ' drafts imported.';
    } catch (e) {
      if (e instanceof Refusal && e.problems) {
        problems.value = e.problems;
        return;
      }
      throw e;
    }
  });
}
</script>
<template>
  <div class="page-actions">
    <button class="button primary" @click="open = true">New task</button>
    <details class="card stack">
      <summary>Import tasks</summary>
      <p>Importing replaces your private draft for each matching key.</p>
      <label
        >Choose folder
        <input type="file" webkitdirectory multiple :disabled="busy" @change="upload"
      /></label>
      <label
        >Choose ZIP <input type="file" accept=".zip" :disabled="busy" @change="upload"
      /></label>
      <button class="button" :disabled="busy" @click="upload()">Import shipped folder</button>
      <ErrorNote v-if="problems"
        >{{ problems.length }} errors, nothing was saved.
        <p v-for="(problem, i) in problems" :key="i">
          <strong>{{ problem.file }} · {{ problem.field }}</strong> {{ problem.message }}
        </p></ErrorNote
      >
      <ErrorNote v-if="failure && !open">{{ failure }}</ErrorNote>
      <AppNote v-if="notice" tone="good" announce>{{ notice }}</AppNote>
    </details>
  </div>
  <ModalDialog v-if="open" title="New task" @close="open = false">
    <form class="stack" @submit.prevent="create">
      <FormField v-slot="{ field }" label="Task key"
        ><input v-bind="field" v-model="key" required pattern="[A-Za-z0-9][A-Za-z0-9_\-]{0,99}"
      /></FormField>
      <FormField v-slot="{ field }" label="Name"
        ><input v-bind="field" v-model="name" required
      /></FormField>
      <label
        >Agent
        <select v-model="agentId" class="input" required>
          <option value="">Choose agent</option>
          <option v-for="a in agents" :key="a.id" :value="a.id">{{ a.name }}</option>
        </select></label
      >
      <FormField v-slot="{ field }" label="Focus"
        ><input v-bind="field" v-model="focus" required
      /></FormField>
      <label
        >Measures
        <select v-model="measures" class="input">
          <option v-for="(label, id) in measureNames" :key="id" :value="id">{{ label }}</option>
        </select></label
      >
      <ErrorNote v-if="failure || agentError">{{ failure || agentError }}</ErrorNote>
      <div class="page-actions">
        <button class="button primary" :disabled="busy">Create draft</button
        ><button type="button" class="button" @click="open = false">Cancel</button>
      </div>
    </form></ModalDialog
  >
</template>
