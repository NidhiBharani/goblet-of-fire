<script setup lang="ts">
import { ref } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { reasonOf } from '../api/call-api';
import AuthLayout from './AuthLayout.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import ExampleResult from './ExampleResult.vue';
import { signIn } from './session';

const route = useRoute();
const router = useRouter();
const email = ref('');
const password = ref('');
const failure = ref<string>();
const busy = ref(false);

/** The page the person asked for. Only a page of this site is followed. */
const next = typeof route.query['next'] === 'string' ? route.query['next'] : '/';

async function submit(): Promise<void> {
  busy.value = true;
  failure.value = undefined;
  try {
    await signIn({ email: email.value, password: password.value });
    await router.push(/^\/(?![/\\])/.test(next) ? next : '/');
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
        <h1>Sign in</h1>
        <p v-if="next !== '/'" class="muted">You will return to the page you requested.</p>
      </div>
      <FormField v-slot="{ field }" label="Email">
        <input v-bind="field" v-model="email" type="email" autocomplete="username" required />
      </FormField>
      <FormField v-slot="{ field }" label="Password">
        <input
          v-bind="field"
          v-model="password"
          type="password"
          autocomplete="current-password"
          required
        />
      </FormField>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <div class="page-actions links">
        <button class="button primary" type="submit" :disabled="busy">Sign in</button>
        <RouterLink class="link" to="/forgot-password">Forgot password</RouterLink>
        <RouterLink class="link" to="/sign-up">Request access</RouterLink>
      </div>
    </form>
    <template #after><ExampleResult /></template>
  </AuthLayout>
</template>

<style scoped>
.links {
  gap: 4px 14px;
}
</style>
