<script setup lang="ts">
import {
  assignmentsSchema,
  assignmentSchema,
  type ModelJob,
  type ModelAnswer,
} from '@goblet/api/models';
import { computed, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { z } from 'zod';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
defineProps<{ approved: ModelAnswer[] }>();
const session = useSession();
const jobs = {
  judge: { title: 'Judge', hint: 'Scores replies' },
  ai_reviewer: { title: 'AI reviewer', hint: 'Checks prompts, rubrics and graders' },
  default_model: { title: 'Default model', hint: 'Drafts model limits from documentation' },
};
const {
  data: assignments,
  failure,
  readAgain,
  retry,
} = useAnswer(() => '/model-assignments', assignmentsSchema);
const {
  data: families,
  failure: familyError,
  readAgain: refreshFamilies,
  retry: retryFamilies,
} = useAnswer(() => '/model-assignments/families-under-test', z.array(z.string()));
const { failure: error, busy: pending, run } = useAction();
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
  <AppCard id="assignments" title="Model assignments">
    <ErrorNote v-if="failure || error || familyError" :retry="[retry, retryFamilies]">{{
      failure || error || familyError
    }}</ErrorNote>
    <LoadingState v-if="!assignments && !failure" />
    <div v-if="assignments" class="fields">
      <FormField v-for="({ title, hint }, job) in jobs" :key="job" :label="title">
        <template #hint
          >{{ hint
          }}<template v-if="job === 'judge'"
            >.
            <RouterLink class="link" to="/judge-calibration">View calibration</RouterLink></template
          ></template
        >
        <template #default="{ field }"
          ><select
            v-bind="field"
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
          </select></template
        >
      </FormField>
    </div>
    <form v-if="newJudge" class="quoted stack" @submit.prevent="changeJudge">
      <p>
        Change the judge to <b>{{ approved.find((m) => m.id === newJudge)?.name }}</b>. Saved
        replies can then be rescored. Earlier results stay as they are.
      </p>
      <FormField v-slot="{ field }" label="Reason"
        ><input v-bind="field" v-model.trim="reason" required maxlength="500"
      /></FormField>
      <div class="page-actions">
        <button class="button primary" :disabled="pending || !reason">Change judge</button
        ><button class="button" type="button" :disabled="pending" @click="newJudge = ''">
          Cancel
        </button>
      </div>
    </form>
    <template v-if="judge && families">
      <AppNote v-if="families.includes(judge)" tone="warn"
        >The judge’s model family is under test in an experiment</AppNote
      >
      <AppNote v-else>The judge’s model family is not under test in any experiment</AppNote>
    </template>
  </AppCard>
</template>
<style scoped>
.fields {
  --field-width: 200px;
}
form.quoted {
  white-space: normal;
}
</style>
