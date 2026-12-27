<script setup lang="ts">
import type { PasswordLinkOwner } from '@goblet/api/account';
import { onMounted, ref } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { reasonOf } from '../api/call-api';
import AuthLayout from './AuthLayout.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { readPasswordLink, usePasswordLink } from './session';

const props = defineProps<{ token: string }>();
const router = useRouter();
const link = ref<PasswordLinkOwner>();
const password = ref('');
const failure = ref<string>();
const busy = ref(false);

onMounted(async () => {
  try {
    link.value = await readPasswordLink(props.token);
  } catch (error) {
    failure.value = reasonOf(error);
  }
});

async function submit(): Promise<void> {
  busy.value = true;
  failure.value = undefined;
  try {
    await usePasswordLink({ token: props.token, password: password.value });
    await router.push('/');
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
        <h1>Set the admin password</h1>
        <p class="muted">This account was created during setup.</p>
      </div>
      <template v-if="link">
        <div class="field">
          <label for="email">Email</label>
          <input id="email" :value="link.email" type="email" autocomplete="username" readonly />
          <p class="muted">Read from .env</p>
        </div>
        <div class="field">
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
      <RouterLink v-else-if="failure" class="button" to="/sign-in">Go to sign-in</RouterLink>
    </form>
  </AuthLayout>
</template>
