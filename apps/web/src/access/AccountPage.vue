<script setup lang="ts">
import { ref, watch } from 'vue';
import { z } from 'zod';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import { account, signup } from './answers';
import { readSession } from './session';
const { data: profile, failure: loadError, readAgain } = useAnswer(() => '/account', account);
const { data: policy } = useAnswer(() => '/sign-up', signup);
const { run, busy, notice, failure } = useAction();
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
  return run(async () => {
    await callApi('PATCH', '/account', { body: { name: name.value }, answer: account });
    await Promise.all([readSession(), readAgain()]);
    return 'Name saved.';
  });
}
function changeEmail() {
  return run(async () => {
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
  return run(async () => {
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
  <h1>Account</h1>
  <ErrorNote v-if="failure || loadError">{{ failure || loadError }}</ErrorNote>
  <p v-if="notice" role="status">{{ notice }}</p>
  <div v-if="profile" class="columns">
    <section class="card stack">
      <h2>Personal details</h2>
      <form class="stack" @submit.prevent="saveName">
        <label class="field"
          >Name<input v-model="name" autocomplete="name" required maxlength="120"
        /></label>
        <div><button class="button" :disabled="busy">Save name</button></div>
      </form>
      <p>Current email · {{ profile.email }}</p>
      <p v-if="profile.pendingEmail">Awaiting confirmation · {{ profile.pendingEmail }}</p>
      <form class="stack" @submit.prevent="changeEmail">
        <label class="field"
          >New email<input v-model="email" type="email" autocomplete="email" required
        /></label>
        <p class="muted">The current address stays active until the new one is confirmed.</p>
        <div><button class="button" :disabled="busy">Change email</button></div>
      </form>
    </section>
    <form class="card stack" @submit.prevent="changePassword">
      <h2>Password</h2>
      <label class="field"
        >Current password<input
          v-model="currentPassword"
          type="password"
          autocomplete="current-password"
          required
      /></label>
      <label class="field"
        >New password<input
          v-model="newPassword"
          type="password"
          autocomplete="new-password"
          :minlength="policy?.passwordMinLength"
          required
      /></label>
      <p v-if="policy" class="muted">At least {{ policy.passwordMinLength }} characters</p>
      <button class="button primary" :disabled="busy">Change password</button>
    </form>
  </div>
</template>
