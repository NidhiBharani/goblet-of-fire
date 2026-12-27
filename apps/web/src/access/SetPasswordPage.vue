<script setup lang="ts">
import type { PasswordLinkOwner } from '@goblet/api/account';
import { onMounted, ref } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { reasonOf, Refusal } from '../api/call-api';
import AuthLayout from './AuthLayout.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import { readSession, projectHome, readPasswordLink, usePasswordLink } from './session';
import { z } from 'zod';
import { callApi } from '../api/call-api';
import { forgetEverything } from '../api/query-client';
import { invitation, roles } from './answers';

const props = defineProps<{ token: string; reset?: boolean; invited?: boolean }>();
const name = ref('');
const details = invitation.extend({
  roleName: z.string().optional(),
  passwordMinLength: z.number(),
});
const invite = ref<z.infer<typeof details>>();
const router = useRouter();
const link = ref<PasswordLinkOwner>();
const password = ref('');
function reason(error: unknown) {
  if (props.invited || !(error instanceof Refusal) || error.status !== 410) return reasonOf(error);
  link.value = undefined;
  return (
    error.message +
    (props.reset
      ? ' Request a new reset link.'
      : ' Restart the platform and use the new link in the setup log.')
  );
}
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
    failure.value = reason(error);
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
    failure.value = reason(error);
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
        <p v-if="invite" class="muted">
          {{ invite.invitedBy }} invited you as {{ roles[invite.role] ?? invite.roleName }} in
          {{ invite.project ?? 'every project' }}.
        </p>
        <p v-else-if="!reset && !invited" class="muted">This account was created during setup.</p>
      </div>
      <template v-if="link">
        <FormField
          v-slot="{ field }"
          label="Email"
          :hint="reset || invited ? '' : 'Read from .env'"
        >
          <input v-bind="field" :value="link.email" type="email" autocomplete="username" readonly />
        </FormField>
        <FormField v-if="invite" v-slot="{ field }" label="Name">
          <input v-bind="field" v-model="name" required autocomplete="name" maxlength="120" />
        </FormField>
        <FormField
          v-slot="{ field }"
          label="New password"
          :hint="`At least ${link.passwordMinLength} characters. Common passwords are refused.`"
        >
          <input
            v-bind="field"
            v-model="password"
            type="password"
            autocomplete="new-password"
            required
          />
        </FormField>
      </template>
      <LoadingState v-else-if="!failure" />
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <div class="page-actions">
        <button v-if="link" class="button primary" type="submit" :disabled="busy">
          Save and continue
        </button>
        <RouterLink v-if="failure" class="button" to="/sign-in">Go to sign-in</RouterLink>
        <RouterLink v-if="reset && failure" class="link" to="/forgot-password"
          >Request a new reset link</RouterLink
        >
      </div>
    </form>
  </AuthLayout>
</template>
