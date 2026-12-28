<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { z } from 'zod';
import { taskVersionSchema, privateDraftSchema } from '@goblet/api/task';
import { useAnswer } from '../api/use-answer';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { holds, useSession } from '../access/session';
import ShareDialog from '../sharing/ShareDialog.vue';
import ChangedWords from '../ui/ChangedWords.vue';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import PageFailure from '../ui/PageFailure.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import PageTabs from '../ui/PageTabs.vue';
import { counted, inWords } from '../ui/words';
import { parts, describe } from './parts';
import { versionState } from './states';
import StateTag from './StateTag.vue';
const props = defineProps<{ projectId: string; taskId: string }>();
const session = useSession(),
  router = useRouter();
const base = computed(() => '/projects/' + props.projectId + '/tasks');
const path = computed(() => base.value + '/' + props.taskId);
const history = taskVersionSchema.extend({
  effect: z.object({ kind: z.string(), savedReplies: z.number(), free: z.boolean() }),
});
const {
  data: versions,
  failure,
  retry,
} = useAnswer(() => path.value + '/versions', history.array());
const { run, busy, failure: problem } = useAction();
const first = ref<string>();
const second = ref<string>();
const left = computed(
  () =>
    versions.value?.find((v) => v.versionId === first.value) ??
    versions.value?.[1] ??
    versions.value?.[0],
);
const right = computed(
  () => versions.value?.find((v) => v.versionId === second.value) ?? versions.value?.[0],
);
const from = computed({ get: () => left.value?.versionId, set: (id) => (first.value = id) });
const to = computed({ get: () => right.value?.versionId, set: (id) => (second.value = id) });
const columns = computed(() =>
  left.value && right.value
    ? versions.value?.length === 1
      ? [left.value]
      : [left.value, right.value]
    : [],
);
type Effect = 'none' | 'rerun_task' | 'rescore';
/** What going from the version on the left to the one on the right does to earlier results. */
const impact = computed<Effect>(() => {
  const a = left.value,
    b = right.value;
  if (!a || !b || a.versionId === b.versionId) return 'none';
  if (a.partHashes['question'] !== b.partHashes['question']) return 'rerun_task';
  return parts.some((p) => a.partHashes[p] !== b.partHashes[p]) ? 'rescore' : 'none';
});
function effectOf({ effect }: NonNullable<typeof left.value>, isRight: boolean): string {
  const kind = isRight ? impact.value : effect.kind;
  if (kind === 'rerun_task') return 'Rerun this task';
  if (kind !== 'rescore') return 'None';
  const count = effect.savedReplies;
  return count
    ? `Rescore ${String(count)} saved ${count === 1 ? 'reply' : 'replies'}`
    : 'Rescore saved replies. There are none yet.';
}
function start(versionId: string) {
  if (right.value?.hasMyDraft && !window.confirm('Replace your private draft with this version?'))
    return;
  return run(async () => {
    await callApi('POST', path.value + '/draft', {
      body: { fromVersionId: versionId },
      answer: privateDraftSchema,
    });
    await router.push(path.value + '/edit');
  });
}
</script>
<template>
  <PageFailure v-if="failure || (problem && !versions)" title="Task versions" :retry
    ><template #breadcrumb><RouterLink :to="base">Tasks</RouterLink></template
    >{{ failure || problem }}</PageFailure
  >
  <ErrorNote v-else-if="failure || problem" :retry>{{ failure || problem }}</ErrorNote>
  <LoadingState v-if="!versions && !failure" />
  <template v-if="versions && left && right">
    <PageHead :title="right.name"
      ><template #breadcrumb><RouterLink :to="base">Tasks</RouterLink> / {{ right.key }}</template>
      <span class="muted"
        >{{ counted(versions.length, 'version') }}.
        {{ columns.length > 1 ? 'What changed is highlighted.' : '' }}</span
      >
    </PageHead>
    <PageTabs label="Task"
      ><RouterLink :to="base + '/' + right.versionId">Definition</RouterLink
      ><RouterLink v-if="holds(session, 'rubric.edit', projectId)" :to="path + '/rubric'"
        >Rubric</RouterLink
      ><RouterLink :to="path + '/versions'">Versions</RouterLink></PageTabs
    >
    <AppCard>
      <div v-if="versions.length > 1" class="toolbar">
        <FormField v-slot="{ field }" label="From"
          ><select v-bind="field" v-model="from">
            <option v-for="v in versions" :key="v.versionId" :value="v.versionId">
              Version {{ v.number }}
            </option>
          </select></FormField
        >
        <FormField v-slot="{ field }" label="To"
          ><select v-bind="field" v-model="to">
            <option v-for="v in versions" :key="v.versionId" :value="v.versionId">
              Version {{ v.number }}
            </option>
          </select></FormField
        >
        <span v-if="right.answersHidden" class="muted">Answers are hidden from your role.</span>
      </div>
      <DataTable fixed>
        <thead>
          <tr>
            <th scope="col" class="component">Component</th>
            <th v-for="(v, i) in columns" :key="i" scope="col">
              <RouterLink class="name" :to="base + '/' + v.versionId"
                >Version {{ v.number }}</RouterLink
              >
              <StateTag :state="versionState(v.state)" />
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="part in parts" :key="part">
            <th scope="row">{{ inWords(part) }}</th>
            <td>
              <div class="text">
                <ChangedWords old :text="describe(left, part)" :other="describe(right, part)" />
              </div>
            </td>
            <template v-if="columns.length > 1"
              ><td v-if="left.partHashes[part] === right.partHashes[part]" class="muted">
                Unchanged
              </td>
              <td v-else>
                <div class="quoted new">
                  <span class="hidden-text">Changed: </span
                  ><ChangedWords :text="describe(right, part)" :other="describe(left, part)" />
                </div></td
            ></template>
          </tr>
          <tr>
            <th scope="row">Reason</th>
            <td v-for="(v, i) in columns" :key="i">{{ v.note }}</td>
          </tr>
          <tr>
            <th scope="row">Judge consistency</th>
            <td v-for="(v, i) in columns" :key="i">
              {{ v.criteria.length ? (v.consistency?.label ?? 'Not tested') : 'No judge' }}
            </td>
          </tr>
          <tr>
            <th scope="row">Effect on results</th>
            <td v-for="(v, i) in columns" :key="i">{{ effectOf(v, i === 1) }}</td>
          </tr>
          <tr v-if="holds(session, 'task.edit', projectId)">
            <th scope="row">New draft</th>
            <td v-for="(v, i) in columns" :key="i">
              <button class="button" :disabled="busy" @click="start(v.versionId)">
                Draft from version {{ v.number }}
              </button>
            </td>
          </tr>
        </tbody></DataTable
      >
    </AppCard>
    <div v-if="impact === 'rescore'" class="page-actions">
      <ShareDialog :id="right.versionId" :key="right.versionId" :project-id type="task" rescore />
      <p class="muted">
        The question has not changed, so no rerun is needed.
        {{
          left.partHashes['criteria'] === right.partHashes['criteria'] &&
          left.partHashes['reasoning'] === right.partHashes['reasoning'] &&
          left.partHashes['answer'] === right.partHashes['answer']
            ? 'Checks do not use the judge, so it costs nothing.'
            : ''
        }}
      </p>
    </div>
  </template>
</template>
<style scoped>
.component {
  width: 145px;
}

td,
tbody th {
  vertical-align: top;
  overflow-wrap: anywhere;
}

thead .badge {
  margin-left: 6px;
}

.text {
  white-space: pre-wrap;
}

/* Both versions stay in view on a phone, where they are compared a few words to a line. */
@media (max-width: 860px) {
  .component {
    width: 92px;
  }

  td .button {
    height: auto;
    padding: 6px 8px;
    white-space: normal;
  }

  thead .badge {
    margin-left: 0;
  }

  td .quoted {
    padding: 6px 8px;
  }
}
</style>
