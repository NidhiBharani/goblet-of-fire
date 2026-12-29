<script setup lang="ts">
import ItemMenu from '../project-settings/ItemMenu.vue';
import { measureNames, taskListSchema, taskSetSchema, type TaskSummary } from '@goblet/api/task';
import { computed, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter, type RouteLocationRaw } from 'vue-router';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import LowSignalTasks from '../experiments/LowSignalTasks.vue';
import ItemActions from '../project-settings/ItemActions.vue';
import ReviewLabel from '../reviews/ReviewLabel.vue';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import { counted } from '../ui/words';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';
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
}>();
const session = useSession();
const base = computed(() => '/projects/' + props.projectId);
const {
  data: sets,
  readAgain: reloadSets,
  failure: setFailure,
  retry: retrySets,
} = useAnswer(() => base.value + '/task-sets', taskSetSchema.array());
const {
  data: list,
  failure,
  retry,
  readAgain,
} = useAnswer(() => base.value + '/tasks', taskListSchema);

const tasks = computed(() =>
  props.rubrics ? list.value?.filter((t) => t.graderTypes.includes('rubric')) : list.value,
);
const route = useRoute();
const router = useRouter();
// A second selection can arrive before the router has committed the first.
const filters = ref(route.query);
watch(
  () => route.query,
  (value) => {
    filters.value = value;
  },
);
function filter(key: string) {
  return computed({
    get: () => {
      const value = filters.value[key];
      return typeof value === 'string' ? value : '';
    },
    set: (value: string) => {
      const { [key]: previous, ...rest } = filters.value;
      if (previous === value) return;
      filters.value = value ? { ...rest, [key]: value } : rest;
      void router.replace({ query: filters.value });
    },
  });
}
const taskSetId = filter('taskSetId');
const focus = filter('focus');
const measures = filter('measures');
const focuses = computed(() => [...new Set(tasks.value?.map((t) => t.tags.focus))].sort());
const selected = computed(() => sets.value?.find((s) => s.id === taskSetId.value));
const shown = computed(() => {
  const rows = tasks.value?.filter(
    (t) =>
      (!focus.value || t.tags.focus === focus.value) &&
      (!measures.value || t.tags.measures === measures.value),
  );
  if (!taskSetId.value || !rows) return rows;
  const byId = new Map(rows.map((t) => [t.taskId, t]));
  return selected.value?.taskIds.flatMap((id) => byId.get(id) ?? []) ?? [];
});
const creatingSet = ref(false);
const setName = ref('');
const creation = useAction();
function createSet() {
  return creation.run(async () => {
    const set = await callApi('POST', base.value + '/task-sets', {
      body: { name: setName.value },
      answer: taskSetSchema,
    });
    await reloadSets();
    await router.replace({ query: { taskSetId: set.id } });
    creatingSet.value = false;
    setName.value = '';
  });
}
const { run, busy, failure: orderFailure } = useAction();
function move(index: number, step: number) {
  return run(async () => {
    const set = selected.value;
    const first = shown.value?.[index];
    const second = shown.value?.[index + step];
    if (!set || !first || !second) return;
    // Keep filtered and private drafts in place.
    const taskIds = set.taskIds.map((id) =>
      id === first.taskId ? second.taskId : id === second.taskId ? first.taskId : id,
    );
    await callApi('PUT', base.value + '/task-sets/' + set.id + '/tasks', {
      body: { taskIds },
      answer: taskSetSchema,
    });
    await reloadSets();
  });
}
const mayEdit = computed(
  () => !props.rubrics && holds(session.value, 'task.edit', props.projectId),
);
const shownSets = computed(() =>
  props.rubrics
    ? []
    : (sets.value ?? [])
        .filter((s) => !taskSetId.value || taskSetId.value === s.id)
        .map(({ id, name, taskIds }) => ({
          key: id + taskIds.join(','),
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
        <ItemActions
          v-if="!rubrics && selected && selected.id !== projectId"
          :id="selected.id"
          kind="task_set"
          :project-id
          :name="selected.name"
          :disabled="selected.disabled"
          list
          @removed="taskSetId = ''"
        />
        <button v-if="mayEdit" class="button" @click="creatingSet = true">New task set</button>
        <button v-if="mayEdit" class="button" :disabled="!sets" @click="adding = true">
          New task
        </button>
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
  <ModalDialog v-if="creatingSet" title="New task set" @close="creatingSet = false">
    <form id="new-set" @submit.prevent="createSet">
      <FormField v-slot="{ field }" label="Set name"
        ><input v-bind="field" v-model="setName" required
      /></FormField>
      <ErrorNote v-if="creation.failure.value">{{ creation.failure.value }}</ErrorNote>
    </form>
    <template #actions="{ close }">
      <button form="new-set" class="button primary" :disabled="creation.busy.value">
        Create set
      </button>
      <button type="button" class="button" @click="close">Cancel</button>
    </template>
  </ModalDialog>
  <NewTask
    v-if="adding && sets"
    :base
    :sets
    :selected="selected?.id ?? ''"
    @close="adding = false"
  />
  <ErrorNote v-if="setFailure" what="Task sets" :retry="retrySets">{{ setFailure }}</ErrorNote>
  <ErrorNote v-if="orderFailure">{{ orderFailure }}</ErrorNote>
  <ErrorNote v-if="failure" :what="rubrics ? 'Rubrics' : 'Tasks'" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!tasks" />
  <div v-if="sets" class="fields">
    <FormField v-slot="{ field }" label="Filter by task set">
      <select v-bind="field" v-model="taskSetId">
        <option value="">All task sets</option>
        <option v-for="set in sets" :key="set.id" :value="set.id">
          {{ set.name }}{{ set.disabled ? ' (disabled)' : '' }}
        </option>
      </select>
    </FormField>
    <FormField v-slot="{ field }" label="Filter by focus">
      <select v-bind="field" v-model="focus">
        <option value="">All focuses</option>
        <option v-for="value in focuses" :key="value" :value="value">{{ value }}</option>
      </select>
    </FormField>
    <FormField v-slot="{ field }" label="Filter by measure">
      <select v-bind="field" v-model="measures">
        <option value="">All measures</option>
        <option v-for="(label, value) in measureNames" :key="value" :value="value">
          {{ label }}
        </option>
      </select>
    </FormField>
  </div>
  <div class="columns library">
    <EmptyState v-if="shown?.length === 0" :title="rubrics ? 'No rubrics yet' : 'No tasks yet'">{{
      rubrics
        ? 'A task has a rubric once a judge marks its replies.'
        : mayEdit
          ? 'Write a task or import tasks from Excel, a folder or a ZIP.'
          : 'Tasks appear here once an Author saves them.'
    }}</EmptyState>
    <div v-else-if="shown" class="column">
      <AppCard>
        <DataTable :min-width="620">
          <thead>
            <tr>
              <th scope="col">Task</th>
              <th scope="col">Task set and focus</th>
              <th scope="col">Measures</th>
              <th scope="col">Graders</th>
              <th scope="col">Review</th>
              <th scope="col">Status</th>
              <th v-if="!rubrics" scope="col"><span class="hidden-text">Actions</span></th>
              <th v-if="mayEdit && selected" scope="col">Order</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(task, index) in shown" :key="task.taskId">
              <th scope="row">
                <div class="mono muted">{{ task.key }}</div>
                <RouterLink class="name" :to="pageOf(task)">{{ task.name }}</RouterLink>
                <div v-if="task.versionId && task.hasMyDraft">
                  <RouterLink class="link" :to="draftOf(task)">My draft</RouterLink>
                </div>
              </th>
              <td class="set">
                {{ task.taskSetName }}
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
                <div v-if="task.disabled">Disabled</div>
                <div v-if="task.versionId" class="muted">Version {{ task.number }}</div>
              </td>
              <td v-if="!rubrics">
                <ItemMenu
                  :id="task.taskId"
                  :name="task.name"
                  kind="task"
                  :project-id
                  :disabled="task.disabled"
                  :owner-id="task.ownerId"
                  :edit-path="
                    mayEdit && holds(session, 'answer.view', projectId) ? draftOf(task) : undefined
                  "
                />
              </td>
              <td v-if="mayEdit && selected">
                <button
                  class="link"
                  :aria-label="'Move ' + task.name + ' up'"
                  :disabled="busy || index === 0"
                  @click="move(index, -1)"
                >
                  Up
                </button>
                <button
                  class="link"
                  :aria-label="'Move ' + task.name + ' down'"
                  :disabled="busy || index === shown.length - 1"
                  @click="move(index, 1)"
                >
                  Down
                </button>
              </td>
            </tr>
          </tbody>
        </DataTable>
      </AppCard>
    </div>
    <div v-if="!rubrics && tasks" class="column aside">
      <ImportTasks
        v-if="mayEdit"
        :key="base"
        :base
        :may-view-answers="holds(session, 'answer.view', projectId)"
        @imported="imported"
      />
      <LowSignalTasks v-if="holds(session, 'experiment.view', projectId)" :project-id />
    </div>
  </div>
</template>

<style scoped>
.set {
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
