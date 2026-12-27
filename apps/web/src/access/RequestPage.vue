<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { z } from 'zod';
import { callApi, Refusal } from '../api/call-api';
import { forgetEverything } from '../api/query-client';
import { useAction } from '../api/use-action';
import ErrorNote from '../ui/ErrorNote.vue';
import AuthLayout from './AuthLayout.vue';
import { signup } from './answers';

const props = defineProps<{ kind: 'signup' | 'forgot' | 'confirm'; token?: string }>();
const router = useRouter();
const name = ref(''),
  email = ref(''),
  password = ref('');
const needsPassword = ref(false);
const policy = ref<z.infer<typeof signup>>();
const { busy, failure, notice, run } = useAction();
const paths = {
  signup: '/sign-up',
  forgot: '/password-reset',
  confirm: '/email-confirmation/send',
};
onMounted(() =>
  run(async () => {
    if (props.kind === 'signup')
      policy.value = await callApi('GET', '/sign-up', { answer: signup });
    if (props.kind === 'confirm') await confirmEmail();
  }),
);
async function confirmEmail() {
  try {
    await callApi('POST', '/email-confirmation/use', {
      body: { token: props.token, password: needsPassword.value ? password.value : undefined },
      answer: z.undefined(),
    });
    forgetEverything();
    await router.replace('/account');
  } catch (error) {
    if (error instanceof Refusal && error.status === 428) {
      needsPassword.value = true;
      return;
    }
    if (error instanceof Refusal && error.status === 410) needsPassword.value = false;
    throw error;
  } finally {
    password.value = '';
  }
}
function submit() {
  return run(async () => {
    const body =
      props.kind === 'signup'
        ? { name: name.value, email: email.value, password: password.value }
        : { email: email.value };
    await callApi('POST', paths[props.kind], { body, answer: z.undefined() });
    password.value = '';
    return 'Check your email. If the address is eligible, a message will arrive shortly.';
  });
}
</script>
<template>
  <AuthLayout
    ><div class="stack">
      <h1>
        {{
          kind === 'signup'
            ? 'Request access'
            : kind === 'forgot'
              ? 'Forgot password'
              : 'Email confirmation'
        }}
      </h1>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <p v-if="notice" role="status">{{ notice }}</p>
      <p v-else-if="policy?.mode === 'invitation_only'">
        Sign-up is by invitation only. Ask an admin for an invitation.
      </p>
      <form v-else-if="needsPassword" class="stack" @submit.prevent="run(confirmEmail)">
        <p>Enter the password you chose at sign-up. If you didn’t sign up, close this page.</p>
        <label class="field"
          >Password<input
            v-model="password"
            type="password"
            required
            autocomplete="current-password"
        /></label>
        <button class="button primary" :disabled="busy">Confirm email</button>
      </form>
      <form
        v-else-if="policy || kind === 'forgot' || (kind === 'confirm' && failure)"
        class="stack"
        @submit.prevent="submit"
      >
        <template v-if="policy">
          <p>Confirm your email, then an admin can assign a role.</p>
          <p v-if="policy.mode === 'email_domains'">Only approved email domains can sign up.</p>
          <label class="field"
            >Name<input v-model="name" required maxlength="120" autocomplete="name"
          /></label>
        </template>
        <p v-if="kind === 'confirm'">
          Enter your current account email for a new link. If your sign-up expired, request access
          again.
        </p>
        <label class="field"
          >Email<input v-model="email" type="email" autocomplete="email" required
        /></label>
        <label v-if="policy" class="field"
          >Password<input
            v-model="password"
            type="password"
            required
            autocomplete="new-password"
            :minlength="policy.passwordMinLength"
          />At least {{ policy.passwordMinLength }} characters</label
        >
        <button class="button primary" :disabled="busy">
          {{
            policy
              ? 'Create account'
              : kind === 'forgot'
                ? 'Send reset link'
                : 'Send new confirmation'
          }}
        </button>
      </form>
      <RouterLink v-if="kind === 'confirm'" class="link" to="/sign-up"
        >Request access again</RouterLink
      >
      <RouterLink class="link" to="/sign-in">Sign in</RouterLink>
    </div></AuthLayout
  >
</template>
