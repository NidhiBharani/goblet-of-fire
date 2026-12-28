<script setup lang="ts">
import { privateDraftSchema, taskSetSchema, type TaskVersionAnswer } from '@goblet/api/task';
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';

const props = defineProps<{ projectId: string; task: TaskVersionAnswer }>();
const emit = defineEmits<{ close: [] }>();
const session = useSession();
const router = useRouter();
const project = ref(props.projectId);
const taskSetId = ref('');
const key = ref(props.task.key);
const projects = computed(() =>
  session.value?.projects.filter(
    (p) =>
      holds(session.value, 'task.edit', p.id) &&
      holds(session.value, 'task.view', p.id) &&
      holds(session.value, 'answer.view', p.id),
  ),
);
const {
  data,
  failure: loadFailure,
  retry,
} = useAnswer(() => '/projects/' + project.value + '/task-sets', taskSetSchema.array());
const sets = computed(() => data.value?.filter((s) => s.id !== props.task.taskSetId));
const { busy, failure, run } = useAction();
watch(project, () => {
  taskSetId.value = '';
});
function copy() {
  return run(async () => {
    const projectId = project.value;
    const { taskId } = await callApi(
      'POST',
      '/projects/' + props.projectId + '/task-versions/' + props.task.versionId + '/copy',
      {
        body: { projectId, taskSetId: taskSetId.value, key: key.value },
        answer: privateDraftSchema,
      },
    );
    await router.push('/projects/' + projectId + '/tasks/' + taskId + '/edit');
  });
}
</script>

<template>
  <ModalDialog title="Copy task" @close="emit('close')">
    <form id="copy-task" class="stack" @submit.prevent="copy">
      <p>
        {{ task.name }}, version {{ task.number }} from {{ task.taskSetName }} will start a private
        draft. Reviews and results stay with the original.
      </p>
      <FormField v-slot="{ field }" label="Destination project">
        <select v-bind="field" v-model="project" required :disabled="busy">
          <option v-for="p in projects" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>
      </FormField>
      <FormField v-slot="{ field }" label="Destination task set">
        <select v-bind="field" v-model="taskSetId" required :disabled="busy">
          <option value="">Choose task set</option>
          <option v-for="set in sets" :key="set.id" :value="set.id">{{ set.name }}</option>
        </select>
      </FormField>
      <ErrorNote v-if="loadFailure" :retry>{{ loadFailure }}</ErrorNote>
      <p v-else-if="sets && !sets.length">
        <RouterLink class="link" :to="'/projects/' + project + '/tasks'"
          >Create another task set</RouterLink
        >
        before copying.
      </p>
      <FormField v-slot="{ field }" label="Task key">
        <input
          v-bind="field"
          v-model="key"
          required
          :disabled="busy"
          pattern="[A-Za-z0-9][A-Za-z0-9_\-]{0,99}"
        />
      </FormField>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    </form>
    <template #actions="{ close }">
      <button class="button primary" form="copy-task" :disabled="busy || !taskSetId">
        Create copy
      </button>
      <button type="button" class="button" @click="close">Cancel</button>
    </template>
  </ModalDialog>
</template>
