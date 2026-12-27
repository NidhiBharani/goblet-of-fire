<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { z } from 'zod';
import { taskVersionSchema, privateDraftSchema } from '@goblet/api/task';
import { useAnswer } from '../api/use-answer';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { holds, useSession } from '../access/session';
import PageHead from '../ui/PageHead.vue';
import PageTabs from '../ui/PageTabs.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import ShareDialog from '../sharing/ShareDialog.vue';
import { parts, describe } from './parts';
const props = defineProps<{ projectId: string; taskId: string }>();
const session = useSession(),
  router = useRouter();
const base = computed(() => '/projects/' + props.projectId + '/tasks');
const path = computed(() => base.value + '/' + props.taskId);
const history = taskVersionSchema.extend({
  consistency: z.object({ label: z.string() }).nullish(),
  effect: z.object({ kind: z.string(), savedReplies: z.number(), free: z.boolean() }),
});
const { data: versions, failure } = useAnswer(() => path.value + '/versions', history.array());
const { run, busy, failure: problem } = useAction();
const first = ref(''),
  second = ref('');
const left = computed(
  () =>
    versions.value?.find((v) => v.versionId === first.value) ??
    versions.value?.[1] ??
    versions.value?.[0],
);
const right = computed(
  () => versions.value?.find((v) => v.versionId === second.value) ?? versions.value?.[0],
);
const columns = computed(() =>
  left.value && right.value
    ? versions.value?.length === 1
      ? [left.value]
      : [left.value, right.value]
    : [],
);
const impact = computed(() => {
  const a = left.value,
    b = right.value;
  if (!a || !b || a.versionId === b.versionId) return 'None';
  if (a.partHashes['question'] !== b.partHashes['question']) return 'Rerun this task';
  return parts.some((p) => a.partHashes[p] !== b.partHashes[p]) ? 'Rescore saved replies' : 'None';
});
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
function choose(event: Event, index: number) {
  if (!(event.target instanceof HTMLSelectElement)) return;
  if (index) second.value = event.target.value;
  else first.value = event.target.value;
}
</script>
<template>
  <ErrorNote v-if="failure || problem">{{ failure || problem }}</ErrorNote>
  <LoadingState v-if="!versions && !failure" />
  <template v-if="versions && left && right">
    <PageHead :title="right.name"
      ><template #breadcrumb><RouterLink :to="base">Tasks</RouterLink> / {{ right.key }}</template
      >{{ versions.length }} versions
      <template #actions>
        <div class="page-actions">
          <label v-for="(label, i) in ['From', 'To']" :key="label"
            >{{ label }}
            <select
              class="input"
              :value="i ? right.versionId : left.versionId"
              @change="choose($event, i)"
            >
              <option v-for="v in versions" :key="v.versionId" :value="v.versionId">
                Version {{ v.number }}
              </option>
            </select></label
          >
        </div></template
      ></PageHead
    >
    <PageTabs label="Task"
      ><RouterLink :to="base + '/' + right.versionId">Definition</RouterLink
      ><RouterLink v-if="holds(session, 'rubric.edit', projectId)" :to="path + '/rubric'"
        >Rubric</RouterLink
      ><RouterLink :to="path + '/versions'">Versions</RouterLink></PageTabs
    >
    <p v-if="right.answersHidden">Answers are hidden.</p>
    <section class="card stack">
      <DataTable fixed :min-width="680">
        <thead>
          <tr>
            <th style="width: 145px">Component</th>
            <th v-for="(v, i) in columns" :key="i">
              <RouterLink class="link" :to="base + '/' + v.versionId"
                >Version {{ v.number }}</RouterLink
              >
              · {{ v.state.replaceAll('_', ' ') }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="part in parts" :key="part">
            <th scope="row">{{ part.charAt(0).toUpperCase() + part.slice(1) }}</th>
            <td class="quoted">{{ describe(left, part) }}</td>
            <template v-if="columns.length > 1"
              ><td v-if="left.partHashes[part] === right.partHashes[part]" class="muted">
                Unchanged
              </td>
              <td v-else class="quoted changed">{{ describe(right, part) }}</td></template
            >
          </tr>
          <tr>
            <th>Reason</th>
            <td v-for="(v, i) in columns" :key="i">{{ v.note }}</td>
          </tr>
          <tr>
            <th>Judge consistency</th>
            <td v-for="(v, i) in columns" :key="i">
              {{ v.criteria.length ? (v.consistency?.label ?? 'Not tested') : 'No judge' }}
            </td>
          </tr>
          <tr>
            <th>Effect on results</th>
            <td v-for="(v, i) in columns" :key="i">
              {{
                i
                  ? impact
                  : v.effect.kind === 'rerun_task'
                    ? 'Rerun this task'
                    : v.effect.kind === 'rescore'
                      ? 'Rescore saved replies'
                      : 'None'
              }}
              · {{ v.effect.savedReplies }} saved replies
            </td>
          </tr>
          <tr v-if="holds(session, 'task.edit', projectId)">
            <th>New draft</th>
            <td v-for="(v, i) in columns" :key="i">
              <button class="button" :disabled="busy" @click="start(v.versionId)">
                Draft from version {{ v.number }}
              </button>
            </td>
          </tr>
        </tbody></DataTable
      >
      <div v-if="impact === 'Rescore saved replies'" class="page-actions">
        <ShareDialog :key="right.versionId" :project-id type="task" :id="right.versionId" rescore />
      </div>
    </section>
  </template>
</template>
<style scoped>
.changed {
  background: var(--accent-bg);
  border-left: 2px solid var(--accent);
}
td {
  vertical-align: top;
  overflow-wrap: anywhere;
}
</style>
