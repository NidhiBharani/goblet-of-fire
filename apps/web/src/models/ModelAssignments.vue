<script setup lang="ts">
import {
  assignmentsSchema,
  assignmentSchema,
  type ModelJob,
  type ModelAnswer,
} from '@goblet/api/models';
import { computed, ref } from 'vue';
import { z } from 'zod';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import StateBadge from '../ui/StateBadge.vue';
import { useAction } from './use-action';
defineProps<{ approved: ModelAnswer[] }>();
const session = useSession();
const jobs = {
  judge: ['Judge', 'Scores replies'],
  ai_reviewer: ['AI reviewer', 'Checks prompts, rubrics and graders'],
  default_model: ['Default model', 'Drafts model limits from documentation'],
};
const {
  data: assignments,
  failure,
  readAgain,
} = useAnswer(() => '/model-assignments', assignmentsSchema);
const {
  data: families,
  failure: familyError,
  readAgain: refreshFamilies,
} = useAnswer(() => '/model-assignments/families-under-test', z.array(z.string()));
const { error, pending, run } = useAction();
const judge = computed(() => assignments.value?.judge?.family);
// A new judge is a version in the change history, so it is saved with a reason.
const newJudge = ref('');
const reason = ref('');
function choose(job: ModelJob, event: Event) {
  const select = event.target;
  if (!(select instanceof HTMLSelectElement)) return;
  const modelEntryId = select.value;
  select.value = assignments.value?.[job]?.modelEntryId ?? '';
  if (job !== 'judge') return assign(job, { modelEntryId });
  newJudge.value = modelEntryId;
  reason.value = '';
}
function changeJudge() {
  return assign('judge', { modelEntryId: newJudge.value, reason: reason.value });
}
function assign(job: ModelJob, body: { modelEntryId: string; reason?: string }) {
  return run(async () => {
    await callApi('PUT', '/model-assignments/' + job, {
      body,
      answer: assignmentSchema,
    });
    newJudge.value = '';
    await Promise.all([readAgain(), refreshFamilies()]);
  });
}
</script>
<template>
  <section id="assignments" class="card stack">
    <h2>Model assignments</h2>
    <ErrorNote v-if="failure || error || familyError">{{
      failure || error || familyError
    }}</ErrorNote>
    <div v-if="assignments" class="jobs">
      <div v-for="([title, hint], job) in jobs" :key="job" class="field">
        <label :for="job">{{ title }}</label>
        <select
          :id="job"
          :value="assignments[job]?.modelEntryId ?? ''"
          :disabled="pending || !holds(session, 'model.assign')"
          @change="choose(job, $event)"
        >
          <option disabled value="">Unassigned</option>
          <option
            v-if="assignments[job] && assignments[job].state !== 'approved'"
            :value="assignments[job].modelEntryId"
            disabled
          >
            {{ assignments[job].name }} ({{ assignments[job].state }})
          </option>
          <option v-for="model in approved" :key="model.id" :value="model.id">
            {{ model.name }}
          </option>
        </select>
        <p class="muted">{{ hint }}</p>
      </div>
    </div>
    <form v-if="newJudge" class="stack" @submit.prevent="changeJudge">
      <p>
        Change the judge to {{ approved.find((m) => m.id === newJudge)?.name }}. Saved replies can
        then be rescored. Earlier results stay as they are.
      </p>
      <div class="field">
        <label for="judge-reason">Reason</label
        ><input id="judge-reason" v-model.trim="reason" required maxlength="500" />
      </div>
      <div class="page-actions">
        <button class="button primary" :disabled="pending || !reason">Change judge</button
        ><button class="button" type="button" :disabled="pending" @click="newJudge = ''">
          Cancel
        </button>
      </div>
    </form>
    <div v-if="judge && families">
      <StateBadge v-if="families.includes(judge)" tone="warn"
        >The judge’s model family is under test in an experiment</StateBadge
      >
      <span v-else class="muted"
        >The judge’s model family is not under test in any experiment.</span
      >
    </div>
  </section>
</template>
<style scoped>
.jobs {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr));
  gap: 14px;
}
select {
  width: 100%;
}
</style>
