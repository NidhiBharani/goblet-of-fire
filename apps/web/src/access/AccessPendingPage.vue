<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { reasonOf } from '../api/call-api';
import AuthLayout from './AuthLayout.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { signOut } from './session';

import { useAnswer } from '../api/use-answer';
import { account, contacts } from './answers';
const { data: profile, failure: profileError } = useAnswer(() => '/account', account);
const { data: admins, failure: contactError } = useAnswer(() => '/access-contacts', contacts);
const router = useRouter();
const failure = ref<string>();

async function leave(): Promise<void> {
  try {
    await signOut();
    await router.push({ name: 'sign-in' });
  } catch (error) {
    failure.value = reasonOf(error);
  }
}
</script>

<template>
  <AuthLayout>
    <div class="stack">
      <div>
        <h1>Access pending</h1>
        <p class="muted">Your account has no role yet. An admin assigns it.</p>
        <p v-if="profile?.confirmedAt">
          Awaiting approval since {{ new Date(profile.confirmedAt).toLocaleString() }}.
        </p>
        <p v-if="admins">
          Admins notified — {{ admins.map((admin) => admin.name).join(', ') }}. You will receive an
          email when access is granted.
        </p>
        <ErrorNote v-if="profileError || contactError">{{
          profileError || contactError
        }}</ErrorNote>
        <button class="button" @click="router.push('/')">Check access</button>
      </div>
      <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
      <button class="button" type="button" @click="leave">Sign out</button>
    </div>
  </AuthLayout>
</template>
