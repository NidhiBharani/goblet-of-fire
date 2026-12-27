<script setup lang="ts">
import { emailChoice, type EmailChoice } from '@goblet/api/email';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';

const labels: Record<EmailChoice['kind'], string> = {
  email_confirmation: 'Email confirmation',
  password_reset: 'Password reset',
  invitation: 'Invitations',
  access_change: 'Access changes',
  access_request: 'Access requests',
  review_request: 'Review requests',
  review_outcome: 'Review outcomes',
  experiment_status: 'Experiment status',
  shared_page: 'Shared pages',
  model_change: 'Model changes',
  budget_alert: 'Budget alerts',
  live_config_change: 'Live config changes',
  results_affected: 'Results affected',
};
const path = '/account/emails';
const answer = emailChoice.array();
const { data, failure: loadError, readAgain, retry } = useAnswer(() => path, answer);
const { run, busy, failure } = useAction();
async function choose({ kind, on }: EmailChoice, event: Event) {
  const box = event.target;
  await run(async () => {
    await callApi('PUT', path, { body: [{ kind, on: !on }], answer });
    await readAgain();
  });
  // The box shows what is saved, also after a refusal.
  if (box instanceof HTMLInputElement)
    box.checked = data.value?.find((choice) => choice.kind === kind)?.on ?? on;
}
</script>

<template>
  <AppCard title="Email notifications">
    <ErrorNote v-if="loadError" :retry>{{ loadError }}</ErrorNote>
    <LoadingState v-else-if="!data" />
    <ul v-else class="rows" :aria-busy="busy">
      <li v-for="choice in data" :key="choice.kind">
        <label class="split">
          {{ labels[choice.kind] }}
          <span class="choice">
            <span v-if="choice.required" class="muted">Required</span>
            <input
              type="checkbox"
              :checked="choice.on"
              :disabled="choice.required"
              @change="choose(choice, $event)"
            />
          </span>
        </label>
      </li>
    </ul>
    <ActionNote :failure="failure" />
  </AppCard>
</template>

<style scoped>
.choice {
  display: flex;
  align-items: center;
  gap: 10px;
}

@media (max-width: 860px) {
  label {
    min-height: 28px;
  }
}
</style>
