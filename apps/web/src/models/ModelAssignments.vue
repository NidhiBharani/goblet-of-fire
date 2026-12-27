<script setup lang="ts">
import {
  assignmentsSchema,
  assignmentSchema,
  type ModelJob,
  type ModelAnswer,
} from '@goblet/api/models';
import { computed } from 'vue';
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
function assign(job: ModelJob, event: Event) {
  const select = event.target;
  if (!(select instanceof HTMLSelectElement)) return;
  const modelEntryId = select.value;
  select.value = assignments.value?.[job]?.modelEntryId ?? '';
  return run(async () => {
    await callApi('PUT', '/model-assignments/' + job, {
      body: { modelEntryId },
      answer: assignmentSchema,
    });
    await Promise.all([readAgain(), refreshFamilies()]);
  });
}
</script>
<template>
  <section class="card stack">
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
          @change="assign(job, $event)"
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
