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
import ErrorNote from '../ui/ErrorNote.vue';
import CrossCheckDialog from './CrossCheckDialog.vue';
const props = defineProps<{ trial: TrialAnswer; projectId: string; snapshot: boolean }>();
const emit = defineEmits<{ saved: [] }>();
const route = useRoute(),
  session = useSession();
const { query } = useAwaitingDiagnosis();
const open = ref(false),
  cause = ref(''),
  note = ref('');
const { busy, run, failure } = useAction();
const failed = computed(() => props.trial.result?.startsWith('failed_'));
const selected = ref('');
watch(
  () => props.trial.crossChecks.find((c) => c.id === route.query.check)?.id,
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
    <div v-for="d in trial.diagnoses" :key="d.id">
      <b>{{ d.number }} · {{ d.cause }}</b> · {{ showMoment(d.at) }}
      <p>{{ d.note }}</p>
      <RouterLink
        v-if="d.crossCheckId"
        class="link"
        :to="{
          name: 'cross-check',
          params: { projectId, trialId: trial.id, crossCheckId: d.crossCheckId },
          query: route.query,
        }"
        >Supporting cross-check</RouterLink
      >
    </div>
    <p v-if="!trial.diagnoses.length" class="muted">No diagnosis yet.</p>
    <template v-if="trial.result === 'not_scored_task_fault'">
      <p>
        Fix the scoring and rescore saved replies for the whole experiment. A change to the question
        requires a new run.
      </p>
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
    <RouterLink
      class="link"
      v-for="c in trial.crossChecks"
      :key="c.id"
      :to="{
        name: 'cross-check',
        params: { projectId, trialId: trial.id, crossCheckId: c.id },
        query: route.query,
      }"
      >Cross-check · {{ c.hypothesis }}</RouterLink
    >
    <template v-if="!snapshot && failed && holds(session, 'experiment.run', projectId)">
      <button class="button" @click="open = true">Cross-check</button>
      <CrossCheckDialog
        v-if="open"
        :project-id="projectId"
        :trial-id="trial.id"
        :original="trial.config.versionId"
        @close="open = false"
      />
    </template>
    <form
      v-if="
        !snapshot &&
        holds(session, 'trial.label', projectId) &&
        (failed || trial.result?.startsWith('not_scored_'))
      "
      class="stack"
      @submit.prevent="save"
    >
      <label v-if="trial.crossChecks.length" class="stack"
        >Supporting cross-check<select v-model="selected">
          <option value="">None</option>
          <option v-for="c in trial.crossChecks" :key="c.id" :value="c.id">
            {{ c.hypothesis }}
          </option>
        </select></label
      >
      <label class="stack"
        >Cause<select v-model="cause" required>
          <option value="">Choose a cause</option>
          <option v-for="value in diagnosisInput.shape.cause.options" :key="value" :value="value">
            {{ value }}
          </option>
        </select></label
      >
      <p v-if="cause" role="status">
        {{
          cause === 'task' || cause === 'platform'
            ? 'Not scored · Left out of the pass rate and included in the unscored share.'
            : 'Failed · Counts as a failure in the pass rate.'
        }}
      </p>
      <label class="stack"
        >Diagnosis note<textarea v-model.trim="note" required maxlength="5000" />
      </label>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <button class="button primary" :disabled="busy || !cause || !note">Save diagnosis</button>
    </form>
  </AppCard>
</template>
<style scoped>
section {
  overflow-wrap: anywhere;
}
select,
textarea {
  max-width: 100%;
  min-width: 0;
}
</style>
