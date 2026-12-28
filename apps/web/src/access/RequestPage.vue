<script setup lang="ts">
import { computed, ref, onMounted } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { z } from 'zod';
import { callApi, Refusal } from '../api/call-api';
import { forgetEverything } from '../api/query-client';
import { useAction } from '../api/use-action';
import ActionNote from '../ui/ActionNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import AuthLayout from './AuthLayout.vue';
import { signup } from './answers';

const props = defineProps<{ kind: 'signup' | 'forgot' | 'confirm'; token?: string }>();
const router = useRouter();
const name = ref(''),
  email = ref(''),
  password = ref('');
const needsPassword = ref(false);
/** The confirmation link did not work, so a new one is offered. */
const needsLink = ref(false);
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
    if (!needsPassword.value) needsLink.value = true;
    throw error;
  } finally {
    password.value = '';
  }
}
const titles = {
  signup: 'Request access',
  forgot: 'Forgot password',
  confirm: 'Email confirmation',
};
const actions = {
  signup: 'Create account',
  forgot: 'Send reset link',
  confirm: 'Send new confirmation',
};
/** What the open form is for. The first call says whether anyone may sign up, or a link works. */
const about = computed(() => {
  if (notice.value) return undefined;
  if (needsPassword.value)
    return 'Enter the password you chose at sign-up. If you did not sign up, close this page.';
  if (props.kind === 'forgot') return 'We will email you a link to set a new password.';
  if (props.kind === 'confirm')
    return needsLink.value
      ? 'Enter your current account email for a new link. If your sign-up expired, request access again.'
      : undefined;
  if (policy.value?.mode === 'invitation_only')
    return 'Sign-up is by invitation only. Ask an admin for an invitation.';
  if (!policy.value) return undefined;
  const steps = 'We will email you a confirmation link. An admin then assigns your role.';
  return policy.value.mode === 'email_domains'
    ? steps + ' Only approved email domains can sign up.'
    : steps;
});
/** The form that asks for a link or an account is open. */
const asking = computed(
  () =>
    !notice.value &&
    !needsPassword.value &&
    (props.kind === 'forgot' ||
      needsLink.value ||
      (policy.value !== undefined && policy.value.mode !== 'invitation_only')),
);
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
  <AuthLayout>
    <div class="stack">
      <div>
        <h1>{{ titles[kind] }}</h1>
        <p v-if="about" class="muted">{{ about }}</p>
      </div>
      <LoadingState v-if="busy && !needsPassword && !asking" />
      <form v-if="needsPassword" class="stack" @submit.prevent="run(confirmEmail)">
        <FormField v-slot="{ field }" label="Password">
          <input
            v-bind="field"
            v-model="password"
            type="password"
            required
            autocomplete="current-password"
          />
        </FormField>
        <ActionNote :failure="failure" />
        <button class="button primary" :disabled="busy">Confirm email</button>
      </form>
      <form v-else-if="asking" class="stack" @submit.prevent="submit">
        <FormField v-if="policy" v-slot="{ field }" label="Name">
          <input v-bind="field" v-model="name" required maxlength="120" autocomplete="name" />
        </FormField>
        <FormField v-slot="{ field }" label="Email">
          <input v-bind="field" v-model="email" type="email" autocomplete="email" required />
        </FormField>
        <FormField
          v-if="policy"
          v-slot="{ field }"
          label="Password"
          :hint="`At least ${policy.passwordMinLength} characters`"
        >
          <input
            v-bind="field"
            v-model="password"
            type="password"
            required
            autocomplete="new-password"
            :minlength="policy.passwordMinLength"
          />
        </FormField>
        <ActionNote :failure="failure" />
        <button class="button primary" :disabled="busy">{{ actions[kind] }}</button>
      </form>
      <ActionNote v-else :failure="failure" :notice="notice" />
      <div class="page-actions links">
        <RouterLink class="link" to="/sign-in">Sign in</RouterLink>
        <RouterLink v-if="kind === 'confirm'" class="link" to="/sign-up"
          >Request access again</RouterLink
        >
      </div>
    </div>
  </AuthLayout>
</template>

<style scoped>
.links {
  gap: 4px 14px;
}
</style>
