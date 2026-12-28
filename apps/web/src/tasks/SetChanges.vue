<script setup lang="ts">
import { taskSetVersionSchema, taskVersionListSchema, type TaskSummary } from '@goblet/api/task';
import { computed, ref } from 'vue';
import { holds, useSession } from '../access/session';
import { callApi, Refusal } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import ModalDialog from '../ui/ModalDialog.vue';
import StateLine from '../ui/StateLine.vue';
import ValueChange from '../ui/ValueChange.vue';
import { counted } from '../ui/words';
import { useTaskSet } from './task-set';

/** What the next version of a task set would change, and publishing it. */
const props = defineProps<{
  projectId: string;
  path: string;
  /** Said only where the project has more than one set. */
  name?: string | undefined;
  tasks: TaskSummary[];
}>();
const session = useSession();
const { number, count, diff, readAgain } = useTaskSet(() => props.path);
const {
  data: all,
  readAgain: reloadVersions,
  failure: versionFailure,
  retry,
} = useAnswer(() => '/projects/' + props.projectId + '/task-versions', taskVersionListSchema);
const mayPublish = computed(() => holds(session.value, 'task.publish', props.projectId));
const label = computed(
  () =>
    (mayPublish.value ? 'Publish version ' + String(number.value + 1) : 'View changes') +
    (props.name ? ' of ' + props.name : ''),
);
const waiting = computed(() =>
  props.tasks.filter(({ taskId }) => diff.value?.blocked.includes(taskId)),
);
const earlier = computed(() =>
  props.tasks.filter(
    (task) =>
      task.versionId &&
      task.versionId !== task.inUseVersionId &&
      task.inUseVersionId &&
      diff.value?.taskVersionIds.includes(task.inUseVersionId),
  ),
);
function reason(task: TaskSummary) {
  if (!task.versionId) return 'Save a version first.';
  if (task.state === 'changes_requested') return 'The reviewer requested changes.';
  if (task.state === 'in_review') return 'The project requires a finished review.';
  return task.reviewMode === 'none'
    ? 'Validate and mark the version ready.'
    : 'Complete validation and review.';
}
const available = computed(() => new Map(all.value?.map((v) => [v.versionId, v])));
const complete = computed(() => diff.value?.taskVersionIds.every((id) => available.value.has(id)));
/** The list leaves out what only its author can see. */
const unseen = computed(() => (diff.value?.blocked.length ?? 0) - waiting.value.length);
const { run, busy, failure } = useAction();
const note = ref('');
const open = ref(false);
function version(id: string) {
  const v = available.value.get(id);
  return v ? `${v.name}, version ${String(v.number)}` : 'Version unavailable';
}
function publish() {
  return run(async () => {
    if (!diff.value || !complete.value) return;
    const { taskVersionIds, incompleteReviewIds } = diff.value;
    try {
      await callApi('POST', props.path + '/versions', {
        body: { note: note.value, taskVersionIds, incompleteReviewIds },
        answer: taskSetVersionSchema,
      });
    } catch (error) {
      if (error instanceof Refusal && error.status === 409)
        await Promise.all([readAgain(), reloadVersions()]);
      throw error;
    }
    await readAgain();
    note.value = '';
    open.value = false;
  });
}
</script>

<template>
  <template v-if="diff && (count || diff.blocked.length || earlier.length)">
    <button class="button" :class="{ primary: mayPublish }" @click="open = true">
      {{ label }}
    </button>
    <ModalDialog v-if="open" :title="'Changes in version ' + (number + 1)" @close="open = false">
      <div class="changes">
        <ErrorNote v-if="versionFailure" :retry>{{ versionFailure }}</ErrorNote>
        <dl class="values">
          <template v-if="diff.taskVersionIds.length">
            <dt>Publication order</dt>
            <dd>
              <ol>
                <li v-for="id in diff.taskVersionIds" :key="id">
                  <RouterLink
                    class="link"
                    :to="{ name: 'task', params: { projectId, versionId: id } }"
                    >{{ version(id) }}</RouterLink
                  >
                </li>
              </ol>
            </dd>
          </template>
          <template v-if="earlier.length">
            <dt>Newer versions left out</dt>
            <dd>
              <StateLine v-for="task in earlier" :key="task.taskId" tone="warn">
                {{ task.name }}, version {{ task.number }}. {{ reason(task) }}
              </StateLine>
            </dd>
          </template>
          <template v-if="diff.added.length">
            <dt>Added</dt>
            <dd>
              <p v-for="id in diff.added" :key="id">{{ version(id) }}</p>
            </dd>
          </template>
          <template v-if="diff.changed.length">
            <dt>Changed</dt>
            <dd>
              <p v-for="pair in diff.changed" :key="pair.to">
                <ValueChange :before="version(pair.from)" :after="version(pair.to)" />
              </p>
            </dd>
          </template>
          <template v-if="diff.removed.length">
            <dt>Removed</dt>
            <dd>
              <p v-for="id in diff.removed" :key="id">{{ version(id) }}</p>
            </dd>
          </template>
          <template v-if="diff.incompleteReviewIds.length">
            <dt>Review not finished</dt>
            <dd>
              <StateLine v-for="id in diff.incompleteReviewIds" :key="id" tone="warn">{{
                version(id)
              }}</StateLine>
            </dd>
          </template>
          <template v-if="diff.blocked.length">
            <dt>Left out until ready</dt>
            <dd>
              <StateLine v-for="task in waiting" :key="task.taskId" tone="warn">{{
                task.name + '. ' + reason(task)
              }}</StateLine>
              <StateLine v-if="unseen" tone="warn">{{
                counted(unseen, 'private draft') + ' of other people'
              }}</StateLine>
            </dd>
          </template>
        </dl>
      </div>
      <form v-if="mayPublish" id="publish" @submit.prevent="publish">
        <FormField
          v-slot="{ field }"
          label="Publication reason"
          :hint="
            !diff.taskVersionIds.length ? 'At least one task needs a ready version.' : undefined
          "
          ><input v-bind="field" v-model="note" required
        /></FormField>
      </form>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <template #actions="{ close }">
        <button
          v-if="mayPublish"
          class="button primary"
          form="publish"
          :disabled="busy || !complete || !diff.taskVersionIds.length"
        >
          Publish
        </button>
        <button class="button" type="button" @click="close">Close</button>
      </template>
    </ModalDialog>
  </template>
</template>

<style scoped>
.changes {
  max-height: 50vh;
  overflow-y: auto;
}
</style>
