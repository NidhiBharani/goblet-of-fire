<script setup lang="ts">
import { measureNames, networkPolicyNames, taskListSchema } from '@goblet/api/task';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import ErrorNote from '../access/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';
import AgentFilter from './AgentFilter.vue';
import { checkTypeNames } from './check-types';

const props = defineProps<{
  projectId: string;
  /** The id of the one agent whose tasks are shown. Left out, or no agent here, shows all. */
  agentId?: string | undefined;
}>();
const { data: tasks, failure } = useAnswer(
  () => `/projects/${props.projectId}/tasks`,
  taskListSchema,
);

const ofAgent = computed(() => tasks.value?.filter(({ agent }) => agent.id === props.agentId));
const shown = computed(() => (ofAgent.value?.length ? ofAgent.value : tasks.value));
</script>

<template>
  <header class="page-title">
    <h1>Tasks</h1>
    <span v-if="tasks && shown" class="muted">
      <template v-if="shown.length < tasks.length">{{ shown.length }} of </template
      >{{ tasks.length }} {{ tasks.length === 1 ? 'task' : 'tasks' }}
    </span>
  </header>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <AgentFilter v-if="tasks" :tasks="tasks" :agent-id="agentId" />
  <section v-if="shown" class="card scroll">
    <table>
      <thead>
        <tr>
          <th scope="col">Task</th>
          <th scope="col">Agent</th>
          <th scope="col">Focus</th>
          <th scope="col">Measures</th>
          <th scope="col">Version</th>
          <th scope="col">Checks</th>
          <th scope="col">Network policy</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="task in shown" :key="task.taskId">
          <th scope="row">
            <RouterLink
              v-if="task.versionId"
              class="link"
              :to="{ name: 'task', params: { projectId, versionId: task.versionId } }"
            >
              {{ task.name }}
            </RouterLink>
            <span v-else>{{ task.name }} (draft)</span>
          </th>
          <td class="name">{{ task.agent.name }}</td>
          <td class="name">{{ task.tags.focus }}</td>
          <td>{{ measureNames[task.tags.measures] }}</td>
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
  min-width: 820px;
}

.name {
  white-space: nowrap;
}
</style>
