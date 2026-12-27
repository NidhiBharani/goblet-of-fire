<script setup lang="ts">
import { emailChoice, type EmailChoice } from '@goblet/api/email';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import FormRow from '../ui/FormRow.vue';
import StateBadge from '../ui/StateBadge.vue';

const labels = {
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
const { data, failure: loadError, readAgain } = useAnswer(() => path, answer);
const { run, busy, failure } = useAction();
function toggle({ kind, on }: EmailChoice) {
  return run(async () => {
    await callApi('PUT', path, { body: [{ kind, on: !on }], answer });
    await readAgain();
  });
}
</script>
<template>
  <AppCard title="Email notifications">
    <div>
      <FormRow
        v-for="choice in data"
        :key="choice.kind"
        v-slot="{ labelledBy }"
        :label="labels[choice.kind]"
      >
        <StateBadge v-if="choice.required" tone="neutral" sign="locked">Required</StateBadge>
        <button
          v-else
          class="button"
          role="switch"
          :aria-labelledby="labelledBy"
          :aria-checked="choice.on"
          :disabled="busy"
          @click="toggle(choice)"
        >
          {{ choice.on ? 'On' : 'Off' }}
        </button>
      </FormRow>
    </div>
    <ActionNote :failure="failure || loadError" />
  </AppCard>
</template>
