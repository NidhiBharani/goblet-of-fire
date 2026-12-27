<script setup lang="ts">
import { ref } from 'vue';
import { suggestionsSchema, suggestionSchema, diagnosisSchema } from '@goblet/api/failures';
import { useSession, holds } from '../access/session';
import { useAnswer } from '../api/use-answer';
import { useAction } from '../api/use-action';
import { callApi } from '../api/call-api';
import AppCard from '../ui/AppCard.vue';
import StateBadge from '../ui/StateBadge.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import { showMoment } from '../experiments/show-moment';
import { inWords } from '../ui/words';
const props = defineProps<{ projectId: string; trialId: string }>();
const emit = defineEmits<{ saved: [] }>();
const session = useSession();
const path = () => '/projects/' + props.projectId + '/trials/' + props.trialId + '/suggestions';
const { data, failure, readAgain } = useAnswer(path, suggestionsSchema);
const { busy, run, failure: problem } = useAction();
const notes = ref<Record<string, string>>({});
function respond(id: string, accept: boolean) {
  return run(async () => {
    const url = path() + '/' + encodeURIComponent(id);
    const text = notes.value[id]?.trim();
    if (accept) {
      await callApi('POST', url + '/accept', { body: { note: text }, answer: diagnosisSchema });
      emit('saved');
    } else {
      await callApi('POST', url + '/reject', { body: { reason: text }, answer: suggestionSchema });
    }
    await readAgain();
  });
}
</script>
<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <AppCard v-else-if="data?.length" title="Suggested causes and fixes">
    <p class="muted">Accepting records a diagnosis in your name. No fix runs automatically.</p>
    <article v-for="s in data" :key="s.id" class="stack">
      <div>
        <StateBadge tone="neutral">{{
          s.state === 'offered' ? 'Suggestion' : inWords(s.state)
        }}</StateBadge>
        <strong>{{ inWords(s.cause) }}</strong>
      </div>
      <p class="quoted">{{ s.fix }}</p>
      <details>
        <summary>Past diagnoses ({{ s.basedOn.length }})</summary>
        <div v-for="past in s.basedOn" :key="past.trialId">
          <RouterLink
            class="link"
            :to="{ name: 'trial', params: { projectId, trialId: past.trialId } }"
            >{{ past.by }} · {{ showMoment(past.at) }}</RouterLink
          >
          <p class="quoted">{{ past.note }}</p>
        </div>
      </details>
      <template v-if="s.state === 'offered' && holds(session, 'trial.label', projectId)">
        <p v-if="s.cause === 'task' || s.cause === 'platform'" class="muted">
          Accepting makes the trial Not scored.
        </p>
        <FormField label="Note for acceptance or reason for rejection" v-slot="{ field }">
          <textarea v-bind="field" v-model="notes[s.id]" rows="2" maxlength="5000" />
        </FormField>
        <div class="page-actions">
          <button
            class="button"
            :disabled="busy || !notes[s.id]?.trim()"
            @click="respond(s.id, true)"
          >
            Accept suggestion
          </button>
          <button
            class="button"
            :disabled="busy || !notes[s.id]?.trim()"
            @click="respond(s.id, false)"
          >
            Reject suggestion
          </button>
        </div>
      </template>
    </article>
    <ErrorNote v-if="problem">{{ problem }}</ErrorNote>
  </AppCard>
</template>
