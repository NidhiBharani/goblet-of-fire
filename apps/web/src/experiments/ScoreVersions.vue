<script setup lang="ts">
import FormField from '../ui/FormField.vue';
import AppCard from '../ui/AppCard.vue';
import RescoreJudge from './RescoreJudge.vue';
import { computed, ref, watch } from 'vue';
import { z } from 'zod';
import { excludedSchema, changesSchema } from '@goblet/api/judge';
import { taskVersionListSchema } from '@goblet/api/task';
import type { ExperimentAnswer } from '@goblet/api/experiment';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import ErrorNote from '../ui/ErrorNote.vue';
import DataTable from '../ui/DataTable.vue';
import { estimateSchema, cost, pending } from '../tasks/judges';
const props = defineProps<{ projectId: string; experiment: ExperimentAnswer }>();
const session = useSession();
const edit = computed(() =>
  holds(session.value, 'score.regrade', props.projectId, props.experiment.owner.id),
);
const path = () =>
  '/projects/' + props.projectId + '/experiments/' + props.experiment.id + '/score-versions';
const {
  data: versions,
  failure,
  readAgain,
} = useAnswer(
  path,
  z.array(
    z.object({
      number: z.number(),
      reason: z.string(),
      official: z.boolean(),
      state: z.string(),
      excluded: excludedSchema,
      changes: changesSchema,
      realModel: z.string().nullable(),
      error: z.string().nullable(),
      limitations: z.string().array(),
    }),
  ),
  (vs) => (vs?.some((v) => pending(v.state)) ? 1200 : false),
);
const { data: tasks, failure: taskError } = useAnswer(
  () => '/projects/' + props.projectId + '/task-versions',
  taskVersionListSchema,
);
const originals = computed(
  () =>
    tasks.value?.filter((t) =>
      props.experiment.plan.tasks.some((p) => p.taskVersionId === t.versionId),
    ) ?? [],
);
const { busy, run, failure: problem } = useAction();
const reason = ref(''),
  judge = ref<string | null>(null);
const chosen = ref<Record<string, string>>({}),
  omitted = ref<Record<string, boolean>>({}),
  notes = ref<Record<string, string>>({});
const estimate = ref<z.infer<typeof estimateSchema>>();
const input = computed(() => ({
  reason: reason.value,
  judgeModelEntryId: judge.value,
  changes: originals.value.flatMap(({ taskId, versionId }) => {
    const id = chosen.value[taskId];
    return !omitted.value[taskId] && id && id !== versionId ? [{ taskId, versionId: id }] : [];
  }),
  excluded: originals.value
    .filter((t) => omitted.value[t.taskId])
    .map((t) => ({ taskId: t.taskId, reason: notes.value[t.taskId] ?? '' })),
}));
watch(input, () => {
  estimate.value = undefined;
});
function submit() {
  return run(async () => {
    if (!estimate.value) {
      estimate.value = await callApi('POST', path() + '/estimate', {
        answer: estimateSchema,
        body: input.value,
      });
      return;
    }
    await callApi('POST', path(), { answer: z.object({ number: z.number() }), body: input.value });
    estimate.value = undefined;
    await readAgain();
  });
}
function official(number: number) {
  return run(async () => {
    await callApi('POST', path() + '/' + String(number) + '/official', {
      answer: z.object({ official: z.literal(true) }),
    });
    await readAgain();
  });
}
</script>
<template>
  <AppCard title="Score versions">
    <ErrorNote v-if="failure || taskError || problem">{{
      failure || taskError || problem
    }}</ErrorNote>
    <div v-for="v in versions" :key="v.number" class="stack">
      <div class="page-head">
        <strong>Version {{ v.number }} · {{ v.official ? 'Official' : v.state }}</strong
        ><button
          v-if="edit && !v.official && v.state === 'completed'"
          class="button"
          :disabled="busy"
          @click="official(v.number)"
        >
          Make version {{ v.number }} official
        </button>
      </div>
      <p>{{ v.reason }} {{ v.realModel }}</p>
      <p v-for="c in v.changes" :key="c.taskId">
        {{ originals.find((t) => t.taskId === c.taskId)?.name }} · Version
        {{ tasks?.find((t) => t.versionId === c.versionId)?.number }}
      </p>
      <p v-for="e in v.excluded" :key="e.taskId">
        Left out · {{ originals.find((t) => t.taskId === e.taskId)?.name }} · {{ e.reason }}
      </p>
      <p v-for="warning in v.limitations" :key="warning">{{ warning }}</p>
      <ErrorNote v-if="v.error">{{ v.error }}</ErrorNote>
    </div>
    <form
      v-if="edit && ['completed', 'cancelled'].includes(experiment.state)"
      class="stack"
      @submit.prevent="submit"
    >
      <fieldset class="stack" :disabled="busy || versions?.some((v) => pending(v.state))">
        <h2>Rescore saved replies</h2>
        <p>All runs are scored together. The agents do not run again.</p>
        <FormField v-slot="{ field }" label="Rescoring reason"
          ><input v-bind="field" v-model="reason" required
        /></FormField>
        <RescoreJudge v-model="judge" />
        <DataTable
          ><thead>
            <tr>
              <th>Task</th>
              <th>Version</th>
              <th>Leave out of every config</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="t in originals" :key="t.taskId">
              <th>{{ t.name }}</th>
              <td>
                <select
                  v-model="chosen[t.taskId]"
                  class="input"
                  :disabled="omitted[t.taskId]"
                  :aria-label="'Version for ' + t.name"
                >
                  <option :value="undefined">Original ({{ t.number }})</option>
                  <option
                    v-for="v in tasks?.filter(
                      (x) => x.taskId === t.taskId && x.versionId !== t.versionId,
                    )"
                    :key="v.versionId"
                    :value="v.versionId"
                  >
                    {{ v.number }}
                  </option>
                </select>
              </td>
              <td>
                <label
                  ><input v-model="omitted[t.taskId]" type="checkbox" />Leave out
                  {{ t.name }}</label
                >
                <input
                  v-if="omitted[t.taskId]"
                  v-model="notes[t.taskId]"
                  class="input"
                  required
                  :aria-label="'Reason to leave out ' + t.name"
                  placeholder="Reason"
                />
              </td>
            </tr></tbody
        ></DataTable>
        <p v-if="estimate">Estimated · {{ cost(estimate) }}</p>
        <button class="button primary" :disabled="!originals.length">
          {{ estimate ? 'Rescore saved replies' : 'Estimate rescoring cost' }}
        </button>
      </fieldset>
    </form>
  </AppCard>
</template>
