<script setup lang="ts">
import { accountSettingsSchema, type AccountSettings } from '@goblet/api/account';
import { ref, useId, watch } from 'vue';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';

const limits = {
  passwordMinLength: ['Minimum password length', 'characters'],
  signInTriesPerAccount: ['Sign-in tries per account', 'tries'],
  signInTriesPerAddress: ['Sign-in tries per IP address', 'tries'],
  signInPauseMinutes: ['Pause after the last try', 'minutes'],
  sessionDays: ['Session', 'days'],
  confirmLinkHours: ['Confirmation link', 'hours'],
  resetLinkHours: ['Reset link', 'hours'],
  invitationLinkDays: ['Invitation link', 'days'],
} as const;
const {
  data,
  failure: loadError,
  readAgain,
  retry,
} = useAnswer(() => '/account-settings', accountSettingsSchema);
const id = useId();
const draft = ref<AccountSettings>();
const domains = ref('');
watch(
  data,
  (value) => {
    if (value && !draft.value) {
      draft.value = { ...value };
      domains.value = value.domains.join(', ');
    }
  },
  { immediate: true },
);
const { run, busy, notice, failure } = useAction();
function save() {
  return run(async () => {
    await callApi('PUT', '/account-settings', {
      body: { ...draft.value, domains: domains.value.split(/[,\s]+/).filter(Boolean) },
      answer: accountSettingsSchema,
    });
    await readAgain();
    return 'Account settings saved.';
  });
}
</script>
<template>
  <AppCard title="Sign-up policy">
    <ErrorNote v-if="loadError" :retry>{{ loadError }}</ErrorNote>
    <LoadingState v-else-if="!draft" />
    <form v-if="draft" class="stack" @submit.prevent="save">
      <FormField v-slot="{ field }" label="Allowed sign-ups">
        <select v-bind="field" v-model="draft.mode">
          <option value="open_with_approval">Open, with approval</option>
          <option value="email_domains">Selected email domains</option>
          <option value="invitation_only">Invitation only</option>
        </select>
      </FormField>
      <FormField
        v-if="draft.mode === 'email_domains'"
        v-slot="{ field }"
        label="Email domains, separated by commas"
      >
        <input v-bind="field" v-model="domains" required />
      </FormField>
      <h3>Account limits</h3>
      <div class="limits">
        <div v-for="([label, unit], key) in limits" :key="key">
          <label :for="`${id}-${key}`">{{ label }}</label>
          <input
            :id="`${id}-${key}`"
            v-model.number="draft[key]"
            class="number"
            type="number"
            required
            :min="key === 'passwordMinLength' ? 8 : 0"
            step="any"
            :aria-describedby="`${id}-${key}-unit`"
          />
          <span :id="`${id}-${key}-unit`" class="muted">{{ unit }}</span>
        </div>
      </div>
      <ActionNote :failure="failure" :notice="notice" />
      <button class="button" :disabled="busy">Save account settings</button>
    </form>
  </AppCard>
</template>

<style scoped>
h3 {
  margin-top: 4px;
}

/* A name, a short figure and its unit in one line each. */
.limits {
  display: grid;
  gap: 6px;
}

.limits > div {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 60px 66px;
  align-items: center;
  gap: 8px;
}

.number {
  width: 100%;
  text-align: right;
  appearance: textfield;
}

.number::-webkit-inner-spin-button {
  appearance: none;
}
</style>
