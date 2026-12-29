<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { z } from 'zod';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ActionNote from '../ui/ActionNote.vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import EmailChoices from './EmailChoices.vue';
import { account, roles, signup } from './answers';
import { readSession, useSession } from './session';

const theme = ref(document.documentElement.dataset['theme'] ?? 'system');
const temporary = ref(false);
watch(theme, (value) => {
  document.documentElement.dataset['theme'] = value;
  try {
    if (value === 'system') localStorage.removeItem('goblet.theme');
    else localStorage.setItem('goblet.theme', value);
    temporary.value = false;
  } catch {
    temporary.value = true;
  }
});

const session = useSession();
const role = computed(() =>
  session.value?.roles
    .map((name) => roles[name] ?? session.value?.customRoleNames?.[name] ?? 'Custom role')
    .join(', '),
);
const {
  data: profile,
  failure: loadError,
  retry,
  readAgain,
} = useAnswer(() => '/account', account);
const { data: policy } = useAnswer(() => '/sign-up', signup);
const naming = useAction();
const moving = useAction();
const securing = useAction();
const name = ref(''),
  email = ref(''),
  currentPassword = ref(''),
  newPassword = ref('');
watch(
  () => profile.value?.name,
  (value) => {
    name.value = value ?? '';
  },
  { immediate: true },
);
function saveName() {
  return naming.run(async () => {
    await callApi('PATCH', '/account', { body: { name: name.value }, answer: account });
    await Promise.all([readSession(), readAgain()]);
    return 'Name saved.';
  });
}
function changeEmail() {
  return moving.run(async () => {
    await callApi('POST', '/account/email', {
      body: { email: email.value },
      answer: z.undefined(),
    });
    email.value = '';
    await readAgain();
    return 'Check the new address for a confirmation link.';
  });
}
function changePassword() {
  return securing.run(async () => {
    await callApi('POST', '/account/password', {
      body: { currentPassword: currentPassword.value, newPassword: newPassword.value },
      answer: z.undefined(),
    });
    currentPassword.value = '';
    newPassword.value = '';
    return 'Password changed. Other sessions have ended.';
  });
}
</script>

<template>
  <PageHead title="Account">
    <span v-if="session" class="muted">{{ session.account.name }}, {{ role }}</span>
  </PageHead>
  <ErrorNote v-if="loadError" what="Account" :retry>{{ loadError }}</ErrorNote>
  <LoadingState v-else-if="!profile" />
  <div v-if="profile" class="columns even">
    <EmailChoices />
    <div class="column">
      <AppCard title="Appearance">
        <FormField
          v-slot="{ field }"
          label="Theme"
          :hint="
            temporary
              ? 'Browser storage is unavailable. This choice lasts until reload.'
              : 'Applies to this browser. System follows your device settings.'
          "
        >
          <select v-bind="field" v-model="theme">
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </FormField>
      </AppCard>
      <AppCard title="Personal details">
        <form class="stack" @submit.prevent="saveName">
          <FormField v-slot="{ field }" label="Name">
            <input v-bind="field" v-model="name" autocomplete="name" required maxlength="120" />
          </FormField>
          <ActionNote :failure="naming.failure.value" :notice="naming.notice.value" />
          <button class="button" :disabled="naming.busy.value">Save name</button>
        </form>
        <form class="stack next" @submit.prevent="changeEmail">
          <FormField label="New email">
            <template #default="{ field }">
              <input v-bind="field" v-model="email" type="email" autocomplete="email" required />
            </template>
            <template #hint
              >Current email: {{ profile.email }}. It stays active until the new one is
              confirmed.</template
            >
          </FormField>
          <AppNote v-if="profile.pendingEmail"
            >Awaiting confirmation: {{ profile.pendingEmail }}</AppNote
          >
          <ActionNote :failure="moving.failure.value" :notice="moving.notice.value" />
          <button class="button" :disabled="moving.busy.value">Change email</button>
        </form>
      </AppCard>
      <AppCard title="Password">
        <form class="stack" @submit.prevent="changePassword">
          <FormField v-slot="{ field }" label="Current password">
            <input
              v-bind="field"
              v-model="currentPassword"
              type="password"
              autocomplete="current-password"
              required
            />
          </FormField>
          <FormField
            v-slot="{ field }"
            label="New password"
            :hint="policy ? `At least ${policy.passwordMinLength} characters` : ''"
          >
            <input
              v-bind="field"
              v-model="newPassword"
              type="password"
              autocomplete="new-password"
              :minlength="policy?.passwordMinLength"
              required
            />
          </FormField>
          <ActionNote :failure="securing.failure.value" :notice="securing.notice.value" />
          <button class="button" :disabled="securing.busy.value">Change password</button>
        </form>
      </AppCard>
    </div>
  </div>
</template>

<style scoped>
.next {
  margin-top: 4px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
</style>
