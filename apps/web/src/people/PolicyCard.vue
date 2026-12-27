<script setup lang="ts">
import { accountSettingsSchema, type AccountSettings } from '@goblet/api/account';
import { ref, watch } from 'vue';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';

const limits = {
  passwordMinLength: 'Minimum password length',
  signInTriesPerAccount: 'Sign-in tries per account',
  signInTriesPerAddress: 'Sign-in tries per IP address',
  signInPauseMinutes: 'Pause (minutes)',
  sessionDays: 'Session (days)',
  confirmLinkHours: 'Confirmation link (hours)',
  resetLinkHours: 'Reset link (hours)',
  invitationLinkDays: 'Invitation link (days)',
};
const {
  data,
  failure: loadError,
  readAgain,
} = useAnswer(() => '/account-settings', accountSettingsSchema);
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
  <section class="card stack">
    <h2>Sign-up policy and account limits</h2>
    <ErrorNote v-if="loadError">{{ loadError }}</ErrorNote>
    <form v-if="draft" class="stack" @submit.prevent="save">
      <label class="stack"
        >Sign-up policy<select v-model="draft.mode" class="input">
          <option value="open_with_approval">Open with approval</option>
          <option value="email_domains">Approved email domains</option>
          <option value="invitation_only">Invitation only</option>
        </select></label
      >
      <label v-if="draft.mode === 'email_domains'" class="field"
        >Email domains, separated by commas<input v-model="domains" required
      /></label>
      <label v-for="(label, key) in limits" :key="key" class="field"
        >{{ label
        }}<input
          v-model.number="draft[key]"
          type="number"
          required
          :min="key === 'passwordMinLength' ? 8 : 0"
          step="any"
      /></label>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <p v-if="notice" role="status">{{ notice }}</p>
      <button class="button primary" :disabled="busy">Save account settings</button>
    </form>
  </section>
</template>
