<script setup lang="ts">
import LowSignalTasks from '../experiments/LowSignalTasks.vue';
import ReviewLabel from '../reviews/ReviewLabel.vue';
import AppCard from '../ui/AppCard.vue';
import { holds, useSession } from '../access/session';
import StateBadge from '../ui/StateBadge.vue';
import SetChanges from './SetChanges.vue';
import LibraryActions from './LibraryActions.vue';
import { modes } from './modes';
import { taskSetSchema } from '@goblet/api/task';
import LoadingState from '../ui/LoadingState.vue';
import EmptyState from '../ui/EmptyState.vue';
import PageHead from '../ui/PageHead.vue';
import DataTable from '../ui/DataTable.vue';
import { measureNames, networkPolicyNames, taskListSchema } from '@goblet/api/task';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import ErrorNote from '../ui/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';
import AgentFilter from './AgentFilter.vue';
import { checkTypeNames } from './check-types';

const props = defineProps<{
  projectId: string;
  rubrics?: boolean;
  /** The id of the one agent whose tasks are shown. Left out, or no agent here, shows all. */
  agentId?: string | undefined;
}>();
const session = useSession();
const base = computed(() => '/projects/' + props.projectId);
const { data: sets, readAgain: reloadSets } = useAnswer(
  () => base.value + '/task-sets',
  taskSetSchema.array(),
);
const {
  data: list,
  failure,
  readAgain,
} = useAnswer(() => `/projects/${props.projectId}/tasks`, taskListSchema);

const tasks = computed(() =>
  props.rubrics ? list.value?.filter((t) => t.graderTypes.includes('rubric')) : list.value,
);
async function imported() {
  await Promise.all([readAgain(), reloadSets()]);
}
const ofAgent = computed(() => tasks.value?.filter(({ agent }) => agent.id === props.agentId));
const shown = computed(() => (ofAgent.value?.length ? ofAgent.value : tasks.value));
</script>

<template>
  <PageHead :title="rubrics ? 'Rubrics' : 'Tasks'">
    <span v-if="tasks && shown" class="muted">
      <template v-if="shown.length < tasks.length">{{ shown.length }} of </template
      >{{ tasks.length }} {{ tasks.length === 1 ? 'task' : 'tasks' }}
    </span>
    <template #actions
      ><LibraryActions
        v-if="!rubrics && holds(session, 'task.edit', projectId)"
        :key="base"
        :base="base"
        @imported="imported" /></template
  ></PageHead>
  <template v-if="!rubrics && tasks"
    ><SetChanges
      v-for="set in sets"
      :key="set.id + set.taskIds.length"
      :set-id="set.id"
      :name="set.name"
      :tasks="tasks"
      :project-id="projectId"
  /></template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!tasks" />
  <AgentFilter v-if="tasks" :tasks="tasks" :agent-id="agentId" />
  <EmptyState v-if="shown?.length === 0" title="No tasks yet" />
  <AppCard v-else-if="shown">
    <DataTable :min-width="820">
      <thead>
        <tr>
          <th scope="col">Key</th>
          <th scope="col">Task</th>
          <th scope="col">Agent</th>
          <th scope="col">Focus</th>
          <th scope="col">Measures</th>
          <th scope="col" class="number">Version</th>
          <th scope="col" class="number">Sessions</th>
          <th scope="col">Graders</th>
          <th scope="col">Review</th>
          <th scope="col">Status</th>
          <th scope="col">Network policy</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="task in shown" :key="task.taskId">
          <td class="mono">{{ task.key }}</td>
          <th scope="row">
            <RouterLink
              v-if="task.versionId"
              class="name"
              :to="{ name: 'task', params: { projectId, versionId: task.versionId } }"
            >
              {{ task.name }}
            </RouterLink>
            <RouterLink
              v-if="task.hasMyDraft"
              class="name"
              :to="base + '/tasks/' + task.taskId + '/edit'"
              >{{ task.versionId ? ' · My draft' : task.name + ' (draft)' }}</RouterLink
            >
          </th>
          <td class="nowrap">{{ task.agent.name }}</td>
          <td class="nowrap">{{ task.tags.focus }}</td>
          <td>{{ measureNames[task.tags.measures] }}</td>
          <td class="number">{{ task.number }}</td>
          <td class="number">{{ task.sessionCount }}</td>
          <td>
            {{
              [
                ...task.checkTypes.map((type) => checkTypeNames[type]),
                ...(task.graderTypes.includes('rubric') ? ['Rubric'] : []),
              ].join(', ')
            }}
          </td>
          <td>
            {{ modes[task.reviewMode]
            }}<ReviewLabel
              v-if="task.review.reviewId"
              :review="task.review"
              :project-id="projectId"
            />
          </td>
          <td>
            <StateBadge
              :tone="task.versionId && task.versionId === task.inUseVersionId ? 'good' : 'neutral'"
              >{{ task.versionId && task.versionId === task.inUseVersionId ? 'Ready · ' : ''
              }}{{ task.state.replaceAll('_', ' ') }}</StateBadge
            >
          </td>
          <td>{{ networkPolicyNames[task.networkPolicy] }}</td>
        </tr>
      </tbody>
    </DataTable>
  </AppCard>
  <LowSignalTasks
    v-if="!rubrics && holds(session, 'experiment.view', projectId)"
    :project-id
    :address="base"
  />
</template>

<style scoped>
.nowrap {
  white-space: nowrap;
}
</style>
