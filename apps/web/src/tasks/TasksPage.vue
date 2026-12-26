<script setup lang="ts">
import { networkPolicyNames, taskListSchema } from '@goblet/api/task';
import { RouterLink } from 'vue-router';
import ErrorNote from '../access/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';
import { checkTypeNames } from './check-types';

const props = defineProps<{ projectId: string }>();
const { data: tasks, failure } = useAnswer(
  () => `/projects/${props.projectId}/tasks`,
  taskListSchema,
);
</script>

<template>
  <header class="page-title">
    <h1>Tasks</h1>
    <span v-if="tasks" class="muted">
      {{ tasks.length }} {{ tasks.length === 1 ? 'task' : 'tasks' }}
    </span>
  </header>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <section v-if="tasks" class="card scroll">
    <table>
      <thead>
        <tr>
          <th scope="col">Task</th>
          <th scope="col">Version</th>
          <th scope="col">Checks</th>
          <th scope="col">Network policy</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="task in tasks" :key="task.versionId">
          <th scope="row">
            <RouterLink
              class="link"
              :to="{ name: 'task', params: { projectId, versionId: task.versionId } }"
            >
              {{ task.name }}
            </RouterLink>
          </th>
          <td>{{ task.number }}</td>
          <td>{{ task.checkTypes.map((type) => checkTypeNames[type]).join(', ') }}</td>
          <td>{{ networkPolicyNames[task.networkPolicy] }}</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<style scoped>
table {
  min-width: 560px;
}
</style>
