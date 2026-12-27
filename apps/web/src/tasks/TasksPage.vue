<script setup lang="ts">
import { measureNames, taskListSchema, taskSetSchema, type TaskSummary } from '@goblet/api/task';
import { computed, ref } from 'vue';
import { RouterLink, type RouteLocationRaw } from 'vue-router';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import LowSignalTasks from '../experiments/LowSignalTasks.vue';
import ReviewLabel from '../reviews/ReviewLabel.vue';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import { counted } from '../ui/words';
import AgentFilter from './AgentFilter.vue';
import { checkTypeNames } from './check-types';
import ImportTasks from './ImportTasks.vue';
import { modes } from './modes';
import NewTask from './NewTask.vue';
import SetChanges from './SetChanges.vue';
import SetSummary from './SetSummary.vue';
import StateTag from './StateTag.vue';
import { taskState } from './states';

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
  retry,
  readAgain,
} = useAnswer(() => base.value + '/tasks', taskListSchema);

const tasks = computed(() =>
  props.rubrics ? list.value?.filter((t) => t.graderTypes.includes('rubric')) : list.value,
);
const ofAgent = computed(() => tasks.value?.filter(({ agent }) => agent.id === props.agentId));
const shown = computed(() => (ofAgent.value?.length ? ofAgent.value : tasks.value));
const mayEdit = computed(
  () => !props.rubrics && holds(session.value, 'task.edit', props.projectId),
);
const shownSets = computed(() =>
  props.rubrics
    ? []
    : (sets.value ?? []).map(({ id, name, taskIds }) => ({
        key: id + String(taskIds.length),
        path: base.value + '/task-sets/' + id,
        name: (sets.value?.length ?? 0) > 1 ? name : undefined,
      })),
);
const adding = ref(false);
/** The status says these already. */
const unfinished = ['in_review', 'changes_requested'];

const draftOf = (task: TaskSummary) => base.value + '/tasks/' + task.taskId + '/edit';
/** A task that was never saved as a version has only its private draft to open. */
function pageOf(task: TaskSummary): RouteLocationRaw {
  return task.versionId
    ? { name: 'task', params: { projectId: props.projectId, versionId: task.versionId } }
    : draftOf(task);
}
function gradersOf({ checkTypes, graderTypes }: TaskSummary): string {
  const names = checkTypes.map((type) => checkTypeNames[type]);
  if (graderTypes.includes('rubric')) names.push('Rubric');
  return (
    [...new Set(names)]
      .map((name, i) => (i && !name.startsWith('JSON') ? name.toLowerCase() : name))
      .join(', ') || 'None yet'
  );
}
async function imported() {
  await Promise.all([readAgain(), reloadSets()]);
}
</script>

<template>
  <PageHead :title="rubrics ? 'Rubrics' : 'Tasks'">
    <span v-if="tasks && shown" class="muted"
      ><template v-if="shown.length < tasks.length">{{ shown.length }} of </template
      >{{ counted(tasks.length, 'task') }}</span
    >
    <SetSummary v-for="{ key, path, name } in shownSets" :key="key" :path :name />
    <template #actions>
      <div class="page-actions">
        <button v-if="mayEdit" class="button" @click="adding = true">New task</button>
        <template v-if="tasks">
          <SetChanges
            v-for="{ key, path, name } in shownSets"
            :key="key"
            :path
            :name
            :tasks
            :project-id
          />
        </template>
      </div>
    </template>
  </PageHead>
  <NewTask v-if="adding" :base @close="adding = false" />
  <ErrorNote v-if="failure" :what="rubrics ? 'Rubrics' : 'Tasks'" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!tasks" />
  <AgentFilter v-if="tasks?.length" :tasks :agent-id />
  <div class="columns library">
    <EmptyState v-if="shown?.length === 0" :title="rubrics ? 'No rubrics yet' : 'No tasks yet'">{{
      rubrics
        ? 'A task has a rubric once a judge marks its replies.'
        : mayEdit
          ? 'Write a task, or import a folder of them.'
          : 'Tasks appear here once an Author saves them.'
    }}</EmptyState>
    <div v-else-if="shown" class="column">
      <AppCard>
        <DataTable :min-width="620">
          <thead>
            <tr>
              <th scope="col">Task</th>
              <th scope="col">Agent</th>
              <th scope="col">Measures</th>
              <th scope="col">Graders</th>
              <th scope="col">Review</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="task in shown" :key="task.taskId">
              <th scope="row">
                <div class="mono muted">{{ task.key }}</div>
                <RouterLink class="name" :to="pageOf(task)">{{ task.name }}</RouterLink>
                <div v-if="task.versionId && task.hasMyDraft">
                  <RouterLink class="link" :to="draftOf(task)">My draft</RouterLink>
                </div>
              </th>
              <td class="agent">
                {{ task.agent.name }}
                <div class="muted">{{ task.tags.focus }}</div>
              </td>
              <td>
                {{ measureNames[task.tags.measures] }}
                <div v-if="task.sessionCount > 1" class="muted">
                  {{ counted(task.sessionCount, 'session') }}
                </div>
                <div v-if="task.networkPolicy !== 'no_internet'" class="muted">
                  {{ task.networkPolicy === 'limited' ? 'Limited network' : 'Internet' }}
                </div>
              </td>
              <td>{{ gradersOf(task) }}</td>
              <td>
                <span class="nowrap">{{ modes[task.reviewMode] }}</span>
                <div v-if="unfinished.includes(task.state) && task.review.reviewId">
                  <RouterLink class="link" :to="base + '/reviews/' + task.review.reviewId"
                    >Open review</RouterLink
                  >
                </div>
                <ReviewLabel
                  v-else-if="task.review.reviewId"
                  :review="task.review"
                  :project-id="projectId"
                />
              </td>
              <td class="nowrap">
                <StateTag :state="taskState(task)" />
                <div v-if="task.versionId" class="muted">Version {{ task.number }}</div>
              </td>
            </tr>
          </tbody>
        </DataTable>
      </AppCard>
    </div>
    <div v-if="!rubrics && tasks" class="column aside">
      <ImportTasks v-if="mayEdit" :key="base" :base @imported="imported" />
      <LowSignalTasks v-if="holds(session, 'experiment.view', projectId)" :project-id />
    </div>
  </div>
</template>

<style scoped>
.agent {
  min-width: 120px;
}

.nowrap {
  white-space: nowrap;
}

/* The list has six columns, so it takes what the cards beside it can spare, and all of it without them. */
.library {
  grid-template-columns: minmax(0, 1fr);
}

@media (min-width: 861px) {
  .library:has(> .aside > *) {
    grid-template-columns: minmax(0, 1fr) 270px;
  }
}
</style>
