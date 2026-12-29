<script setup lang="ts">
import { diagnosisSchema, suggestionSchema, suggestionsSchema } from '@goblet/api/failures';
import { computed, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { showMoment } from '../experiments/show-moment';
import AppCard from '../ui/AppCard.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import StateBadge from '../ui/StateBadge.vue';
import { counted, inWords } from '../ui/words';

/** Accepting a suggestion records a new human diagnosis, with a note of its own. */
const props = defineProps<{ projectId: string; trialId: string }>();
const emit = defineEmits<{ saved: [] }>();
const session = useSession();
const path = () => `/projects/${props.projectId}/trials/${props.trialId}/suggestions`;
const { data, failure, readAgain, retry } = useAnswer(path, suggestionsSchema);
const mayAnswer = computed(() => holds(session.value, 'trial.label', props.projectId));
const { busy, run, failure: problem } = useAction();
/** The one being answered, and how. */
const answering = ref<{ id: string; accept: boolean }>();
const note = ref('');
function answer(id: string, accept: boolean) {
  note.value = '';
  answering.value = { id, accept };
}
function save() {
  return run(async () => {
    if (!answering.value) return;
    const { id, accept } = answering.value;
    const url = path() + '/' + encodeURIComponent(id);
    if (accept)
      await callApi('POST', url + '/accept', {
        body: { note: note.value },
        answer: diagnosisSchema,
      });
    else
      await callApi('POST', url + '/reject', {
        body: { reason: note.value },
        answer: suggestionSchema,
      });
    answering.value = undefined;
    await readAgain();
    if (accept) emit('saved');
  });
}
</script>

<template>
  <ErrorNote v-if="failure" :retry>Suggestions could not be read. {{ failure }}</ErrorNote>
  <AppCard v-else-if="data?.length" title="Suggested causes and fixes">
    <p class="muted">
      From past diagnoses of like failures. Nothing changes until one is accepted.
    </p>
    <div class="rows">
      <article v-for="s in data" :key="s.id" class="stack">
        <div class="split">
          <b>{{ inWords(s.cause) }}</b>
          <StateBadge v-if="s.state === 'offered'" tone="neutral" sign="unsure"
            >Suggestion</StateBadge
          >
          <StateBadge v-else :tone="s.state === 'accepted' ? 'good' : 'neutral'">{{
            inWords(s.state)
          }}</StateBadge>
        </div>
        <p class="fix">{{ s.fix }}</p>
        <details>
          <summary>{{ counted(s.basedOn.length, 'past diagnosis', 'past diagnoses') }}</summary>
          <ul class="stack">
            <li v-for="past in s.basedOn" :key="past.trialId">
              <RouterLink
                class="link"
                :to="{ name: 'trial', params: { projectId, trialId: past.trialId } }"
                >{{ past.by }}, {{ showMoment(past.at) }}</RouterLink
              >
              <p v-if="past.note !== s.fix">{{ past.note }}</p>
            </li>
          </ul>
        </details>
        <template v-if="s.state === 'offered' && mayAnswer">
          <form v-if="answering?.id === s.id" class="stack" @submit.prevent="save">
            <FormField
              v-slot="{ field }"
              :label="answering.accept ? 'Diagnosis note' : 'Reason for rejection'"
              :hint="
                !answering.accept
                  ? undefined
                  : s.cause === 'task' || s.cause === 'platform'
                    ? 'Saves this cause in your name. The trial becomes Not scored.'
                    : 'Saves this cause in your name. The trial still counts as a failure.'
              "
            >
              <textarea v-bind="field" v-model.trim="note" rows="2" maxlength="5000" required />
            </FormField>
            <ErrorNote v-if="problem">{{ problem }}</ErrorNote>
            <div class="page-actions">
              <button class="button primary" :disabled="busy || !note">
                {{ answering.accept ? 'Accept suggestion' : 'Reject suggestion' }}
              </button>
              <button class="button" type="button" @click="answering = undefined">Cancel</button>
            </div>
          </form>
          <div v-else class="page-actions">
            <button
              v-if="holds(session, 'trial.diagnose', projectId)"
              class="button"
              type="button"
              :disabled="busy"
              @click="answer(s.id, true)"
            >
              Accept
            </button>
            <button class="button" type="button" :disabled="busy" @click="answer(s.id, false)">
              Reject
            </button>
          </div>
        </template>
      </article>
    </div>
  </AppCard>
</template>

<style scoped>
.rows {
  overflow-wrap: anywhere;
}

.rows > :first-child {
  padding-top: 0;
}

.rows > :last-child {
  padding-bottom: 0;
}

.fix {
  white-space: pre-line;
}

ul {
  gap: 6px;
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
}
</style>
