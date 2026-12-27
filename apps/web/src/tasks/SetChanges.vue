<script setup lang="ts">
import ValueChange from '../ui/ValueChange.vue';
import AppCard from '../ui/AppCard.vue';
import {
  changesSchema,
  taskSetVersionSchema,
  taskVersionListSchema,
  type TaskSummary,
} from '@goblet/api/task';
import { computed, ref } from 'vue';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import { useAction } from '../api/use-action';
import { callApi } from '../api/call-api';
import ErrorNote from '../ui/ErrorNote.vue';
const props = defineProps<{
  projectId: string;
  setId: string;
  name: string;
  tasks: TaskSummary[];
}>();
const session = useSession();
const base = () => '/projects/' + props.projectId;
const path = () => base() + '/task-sets/' + props.setId;
const {
  data: versions,
  readAgain: reload,
  failure: versionError,
} = useAnswer(() => path() + '/versions', taskSetVersionSchema.array());
const {
  data: diff,
  readAgain,
  failure: diffError,
} = useAnswer(() => path() + '/changes', changesSchema);
const { data: all } = useAnswer(() => base() + '/task-versions', taskVersionListSchema);
const number = computed(() => versions.value?.[0]?.number ?? 0);
const { run, busy, failure } = useAction();
const note = ref(''),
  open = ref(false);
function version(id: string) {
  const v = all.value?.find((x) => x.versionId === id);
  return v ? v.name + ' v' + String(v.number) : id;
}
function publish() {
  return run(async () => {
    await callApi('POST', path() + '/versions', {
      body: { note: note.value },
      answer: taskSetVersionSchema,
    });
    await Promise.all([reload(), readAgain()]);
    note.value = '';
    open.value = false;
  });
}
</script>
<template>
  <ErrorNote v-if="versionError || diffError">{{ versionError || diffError }}</ErrorNote>
  <AppCard v-if="versions && diff">
    <div class="page-head">
      <div>
        <strong>{{ name }}</strong> ·
        {{ number ? 'Set version ' + number + ' is in use.' : 'No published version.' }} Version
        {{ number + 1 }} is a draft with
        {{ diff.added.length + diff.removed.length + diff.changed.length }} changes.
        <span v-if="diff.blocked.length">{{ diff.blocked.length }} blocked.</span>
      </div>
      <div class="page-actions">
        <button class="button" :aria-expanded="open" @click="open = !open">View changes</button>
        <form
          v-if="holds(session, 'task.publish', projectId)"
          class="page-actions"
          @submit.prevent="publish"
        >
          <input
            v-model="note"
            class="input"
            required
            aria-label="Publication reason"
            placeholder="Publication reason"
          /><button
            class="button primary"
            :disabled="busy || !!diff.blocked.length || !diff.taskVersionIds.length"
          >
            Publish version {{ number + 1 }}
          </button>
        </form>
      </div>
    </div>
    <p v-for="id in diff.incompleteReviewIds" :key="id">Review not finished · {{ version(id) }}</p>
    <div v-if="open">
      <p v-for="id in diff.added" :key="id">Added · {{ version(id) }}</p>
      <p v-for="id in diff.removed" :key="id">Removed · {{ version(id) }}</p>
      <p v-for="pair in diff.changed" :key="pair.to">
        <ValueChange :before="version(pair.from)" :after="version(pair.to)" />
      </p>
      <p v-for="id in diff.blocked" :key="id">
        Needs a ready version · {{ tasks.find((t) => t.taskId === id)?.name ?? id }}
      </p>
    </div>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  </AppCard>
</template>
