<script setup lang="ts">
import type { PasswordLinkOwner } from '@goblet/api/account';
import { onMounted, ref } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { reasonOf } from '../api/call-api';
import AuthLayout from './AuthLayout.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { readSession, projectHome, readPasswordLink, usePasswordLink } from './session';

import { z } from 'zod';
import { callApi } from '../api/call-api';
import { forgetEverything } from '../api/query-client';
import { invitation, roles } from './answers';

const props = defineProps<{ token: string; reset?: boolean; invited?: boolean }>();
const name = ref('');
const details = invitation.extend({ passwordMinLength: z.number() });
const invite = ref<z.infer<typeof details>>();
const router = useRouter();
const link = ref<PasswordLinkOwner>();
const password = ref('');
const failure = ref<string>();
const busy = ref(false);

onMounted(async () => {
  try {
    if (props.invited) {
      invite.value = await callApi('POST', '/invitation/read', {
        body: { token: props.token },
        answer: details,
      });
      link.value = invite.value;
    } else link.value = await readPasswordLink(props.token);
  } catch (error) {
    failure.value = reasonOf(error);
  }
});

async function submit(): Promise<void> {
  busy.value = true;
  failure.value = undefined;
  try {
    if (invite.value) {
      await callApi('POST', '/invitation/use', {
        body: { token: props.token, name: name.value, password: password.value },
        answer: z.undefined(),
      });
      forgetEverything();
      const project = invite.value.projectId;
      await router.replace(project ? projectHome(await readSession(), project) : '/');
      return;
    }
    await usePasswordLink({ token: props.token, password: password.value });
    await router.replace('/');
  } catch (error) {
    failure.value = reasonOf(error);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthLayout>
    <form class="stack" @submit.prevent="submit">
      <div>
        <h1 v-if="invited">Accept invitation</h1>
        <h1 v-else-if="reset">Reset password</h1>
        <h1 v-else>Set the admin password</h1>
        <p v-if="!reset && !invited" class="muted">This account was created during setup.</p>
      </div>
      <template v-if="link">
        <div class="field">
          <label for="email">Email</label>
          <input id="email" :value="link.email" type="email" autocomplete="username" readonly />
          <p v-if="!reset && !invited" class="muted">Read from .env</p>
        </div>
        <div class="field">
          <template v-if="invite"
            ><p>
              {{ invite.invitedBy }} invited you as {{ roles[invite.role] }} ·
              {{ invite.project ?? 'All projects' }}
            </p>
            <label for="name">Name</label
            ><input id="name" v-model="name" required autocomplete="name" maxlength="120"
          /></template>
          <label for="password">New password</label>
          <input
            id="password"
            v-model="password"
            type="password"
            autocomplete="new-password"
            aria-describedby="password-rule"
            required
          />
          <p id="password-rule" class="muted">
            At least {{ link.passwordMinLength }} characters. Common passwords are refused.
          </p>
        </div>
      </template>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <button v-if="link" class="button primary" type="submit" :disabled="busy">
        Save and continue
      </button>
      <RouterLink v-if="reset && failure" class="link" to="/forgot-password"
        >Request a new reset link</RouterLink
      >
      <RouterLink v-if="failure" class="button" to="/sign-in">Go to sign-in</RouterLink>
    </form>
  </AuthLayout>
</template>
