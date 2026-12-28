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
import LoadingState from '../ui/LoadingState.vue';
import StateBadge from '../ui/StateBadge.vue';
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
  retry,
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
const {
  data: tasks,
  failure: taskError,
  retry: retryTasks,
} = useAnswer(() => '/projects/' + props.projectId + '/task-versions', taskVersionListSchema);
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
/** A version in the words of a badge. The official one is what every page shows. */
function stateOf({ official, state }: { official: boolean; state: string }): {
  tone: 'good' | 'bad' | 'warn' | 'neutral';
  sign?: 'waiting' | 'live';
  words: string;
} {
  if (official) return { tone: 'good', words: 'Official' };
  if (state === 'waiting') return { tone: 'neutral', sign: 'waiting', words: 'Waiting' };
  if (state === 'running') return { tone: 'warn', sign: 'live', words: 'Running' };
  if (state === 'failed') return { tone: 'bad', words: 'Failed' } as const;
  return { tone: 'neutral', words: 'Completed' };
}
const mayRescore = computed(
  () => edit.value && ['completed', 'cancelled'].includes(props.experiment.state),
);
</script>
<template>
  <div class="columns" :class="{ even: mayRescore, one: !mayRescore }">
    <AppCard title="Score versions">
      <ErrorNote v-if="failure || taskError || problem" :retry="[retry, retryTasks]">{{
        failure || taskError || problem
      }}</ErrorNote>
      <LoadingState v-else-if="!versions" />
      <div v-if="versions" class="rows">
        <div v-for="v in versions" :key="v.number" class="split">
          <div class="about">
            <p class="version">
              <b>Version {{ v.number }}</b>
              <StateBadge :tone="stateOf(v).tone" :sign="stateOf(v).sign">{{
                stateOf(v).words
              }}</StateBadge>
              <span v-if="v.realModel" class="muted">Judge {{ v.realModel }}</span>
            </p>
            <p>{{ v.reason }}</p>
            <p v-for="c in v.changes" :key="c.taskId" class="muted">
              {{ originals.find((t) => t.taskId === c.taskId)?.name }} · Version
              {{ tasks?.find((t) => t.versionId === c.versionId)?.number }}
            </p>
            <p v-for="e in v.excluded" :key="e.taskId" class="muted">
              Left out · {{ originals.find((t) => t.taskId === e.taskId)?.name }} · {{ e.reason }}
            </p>
            <p v-for="warning in v.limitations" :key="warning" class="muted">{{ warning }}</p>
            <ErrorNote v-if="v.error">{{ v.error }}</ErrorNote>
          </div>
          <button
            v-if="edit && !v.official && v.state === 'completed'"
            class="button"
            type="button"
            :disabled="busy"
            @click="official(v.number)"
          >
            Make version {{ v.number }} official
          </button>
        </div>
      </div>
    </AppCard>
    <AppCard v-if="mayRescore" title="Rescore saved replies">
      <p class="muted">All runs are scored together. The agents do not run again.</p>
      <form @submit.prevent="submit">
        <fieldset class="stack" :disabled="busy || versions?.some((v) => pending(v.state))">
          <div class="fields">
            <FormField v-slot="{ field }" label="Rescoring reason"
              ><input v-bind="field" v-model="reason" required
            /></FormField>
            <RescoreJudge v-model="judge" />
          </div>
          <LoadingState v-if="!tasks" />
          <div v-else class="tasks">
            <DataTable :min-width="400">
              <thead>
                <tr>
                  <th scope="col">Task</th>
                  <th scope="col">Version</th>
                  <th scope="col">Every config</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="t in originals" :key="t.taskId">
                  <th scope="row">{{ t.name }}</th>
                  <td>
                    <select
                      v-model="chosen[t.taskId]"
                      :disabled="omitted[t.taskId]"
                      :aria-label="'Version for ' + t.name"
                    >
                      <option :value="undefined">Original ({{ t.number }})</option>
                      <option
                        v-for="v in tasks?.filter(
                          (x) =>
                            x.taskId === t.taskId &&
                            x.versionId !== t.versionId &&
                            ['accepted', 'not_reviewed', 'replaced'].includes(x.review.state),
                        )"
                        :key="v.versionId"
                        :value="v.versionId"
                      >
                        {{ v.number }}, {{ v.review.label }}
                      </option>
                    </select>
                  </td>
                  <td>
                    <label class="omit"
                      ><input v-model="omitted[t.taskId]" type="checkbox" />Leave out
                      <span class="hidden-text">{{ t.name }}</span></label
                    >
                    <input
                      v-if="omitted[t.taskId]"
                      v-model="notes[t.taskId]"
                      class="why"
                      required
                      :aria-label="'Reason to leave out ' + t.name"
                      placeholder="Reason"
                    />
                  </td>
                </tr>
              </tbody>
            </DataTable>
          </div>
          <p v-if="estimate">Estimated · {{ cost(estimate) }}</p>
          <button class="button primary" type="submit" :disabled="!originals.length">
            {{ estimate ? 'Rescore saved replies' : 'Estimate rescoring cost' }}
          </button>
        </fieldset>
      </form>
    </AppCard>
  </div>
</template>

<style scoped>
.one {
  grid-template-columns: minmax(0, 1fr);
}

.about {
  flex: 1 1 240px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.version,
.omit {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
}

.omit {
  position: relative;
}

fieldset {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

/* An experiment can have many tasks, and few of them change. */
.tasks {
  max-height: 340px;
  overflow-y: auto;
}

.why {
  width: 100%;
  margin-top: 4px;
}
</style>
