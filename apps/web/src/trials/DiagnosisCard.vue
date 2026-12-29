<script setup lang="ts">
import AppCard from '../ui/AppCard.vue';
import { diagnosisInput, diagnosisSchema } from '@goblet/api/failures';
import type { TrialAnswer } from '@goblet/api/trial';
import { ref, computed, watch } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { showMoment } from '../experiments/show-moment';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import { inWords } from '../ui/words';
import CrossCheckDialog from './CrossCheckDialog.vue';
type DiagnosisTrial = Pick<TrialAnswer, 'id' | 'result' | 'diagnoses'> &
  Partial<Pick<TrialAnswer, 'crossChecks' | 'task' | 'scoredTaskVersionId' | 'run'>>;
const props = defineProps<{ trial: DiagnosisTrial; projectId: string; snapshot: boolean }>();
const emit = defineEmits<{ saved: [] }>();
const route = useRoute(),
  session = useSession();
const { query } = useAwaitingDiagnosis();
const open = ref(false),
  cause = ref(''),
  note = ref('');
const { busy, run, failure } = useAction();
const failed = computed(() => props.trial.result?.startsWith('failed_'));
const fullTrial = computed(
  () => !!props.trial.crossChecks && holds(session.value, 'experiment.view', props.projectId),
);
const mayCrossCheck = computed(
  () =>
    fullTrial.value &&
    !props.snapshot &&
    failed.value &&
    holds(session.value, 'experiment.run', props.projectId),
);
const mayDiagnose = computed(
  () =>
    !props.snapshot &&
    holds(session.value, 'trial.diagnose', props.projectId) &&
    (failed.value ||
      (props.trial.diagnoses.length && props.trial.result?.startsWith('not_scored_'))),
);
/** What the chosen cause does to the pass rate, as rules.md has it. */
const effect = computed(() => {
  if (!cause.value) return undefined;
  return cause.value === 'task' || cause.value === 'platform'
    ? 'Not scored. Left out of the pass rate and included in the unscored share.'
    : 'Failed. Counts as a failure in the pass rate.';
});
const crossCheck = (id: string) => ({
  name: 'cross-check',
  params: { projectId: props.projectId, trialId: props.trial.id, crossCheckId: id },
  query: route.query,
});
const selected = ref('');
watch(
  () => props.trial.crossChecks?.find((c) => c.id === route.query.check)?.id,
  (id) => (selected.value = id ?? ''),
  { immediate: true },
);
function save() {
  return run(async () => {
    await callApi(
      'POST',
      '/projects/' + props.projectId + '/trials/' + props.trial.id + '/diagnoses',
      {
        body: { cause: cause.value, note: note.value, crossCheckId: selected.value || undefined },
        answer: diagnosisSchema.loose(),
      },
    );
    note.value = '';
    cause.value = '';
    emit('saved');
  });
}
</script>
<template>
  <AppCard title="Diagnosis">
    <template v-if="mayCrossCheck" #aside>
      <button class="button" @click="open = true">Cross-check</button>
    </template>
    <CrossCheckDialog
      v-if="open"
      :project-id="projectId"
      :trial-id="trial.id"
      @close="open = false"
    />
    <p v-if="!trial.diagnoses.length" class="muted">No diagnosis yet.</p>
    <ol v-else class="rows">
      <li v-for="d in trial.diagnoses" :key="d.id">
        <div class="split">
          <b>{{ inWords(d.cause) }}</b>
          <span class="muted">{{ inWords(d.source) }} · {{ showMoment(d.at) }}</span>
        </div>
        <p>{{ d.note }}</p>
        <RouterLink v-if="fullTrial && d.crossCheckId" class="link" :to="crossCheck(d.crossCheckId)"
          >Supporting cross-check</RouterLink
        >
      </li>
    </ol>
    <AppNote v-if="trial.task && trial.result === 'not_scored_task_fault'">
      Fix the scoring and rescore saved replies for the whole experiment. A change to the question
      requires a new run.
      <template #actions>
        <RouterLink
          class="link"
          :to="{
            name: 'task',
            params: { projectId, versionId: trial.scoredTaskVersionId ?? trial.task.versionId },
          }"
          >{{ holds(session, 'task.edit', projectId) ? 'Fix task' : 'View task' }}</RouterLink
        >
        <RouterLink
          v-if="trial.run"
          class="link"
          :to="{
            name: 'experiment-validity',
            params: { projectId, experimentId: trial.run.experiment.id },
            query,
          }"
          >Rescoring on Validity</RouterLink
        >
      </template>
    </AppNote>
    <div v-if="trial.crossChecks?.length">
      <h3>Cross-checks</h3>
      <ul class="rows">
        <li v-for="c in trial.crossChecks" :key="c.id">
          <RouterLink class="link" :to="crossCheck(c.id)">{{ c.hypothesis }}</RouterLink>
          <p class="muted">{{ showMoment(c.at) }}</p>
        </li>
      </ul>
    </div>
    <form v-if="mayDiagnose" class="stack" @submit.prevent="save">
      <FormField v-slot="{ field }" label="Cause" :hint="effect">
        <select v-bind="field" v-model="cause" required>
          <option value="">Choose a cause</option>
          <option v-for="value in diagnosisInput.shape.cause.options" :key="value" :value="value">
            {{ inWords(value) }}
          </option>
        </select>
      </FormField>
      <FormField v-if="trial.crossChecks?.length" v-slot="{ field }" label="Supporting cross-check">
        <select v-bind="field" v-model="selected">
          <option value="">None</option>
          <option v-for="c in trial.crossChecks" :key="c.id" :value="c.id">
            {{ c.hypothesis }}
          </option>
        </select>
      </FormField>
      <FormField v-slot="{ field }" label="Diagnosis note">
        <textarea v-bind="field" v-model.trim="note" required rows="2" maxlength="5000" />
      </FormField>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <button class="button primary" :disabled="busy || !cause || !note">Save diagnosis</button>
    </form>
  </AppCard>
</template>

<style scoped>
.rows,
.card {
  overflow-wrap: anywhere;
}

.rows > li:first-child {
  padding-top: 0;
}

.rows > li:last-child {
  padding-bottom: 0;
}

h3 {
  margin-bottom: 6px;
}

form {
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
</style>
