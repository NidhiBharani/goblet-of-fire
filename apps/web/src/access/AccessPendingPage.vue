<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { reasonOf } from '../api/call-api';
import AuthLayout from './AuthLayout.vue';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { showMoment } from '../experiments/show-moment';
import { signOut } from './session';
import { useAnswer } from '../api/use-answer';
import { account, contacts, listed } from './answers';

const { data: profile, failure: profileError, retry } = useAnswer(() => '/account', account);
const {
  data: admins,
  failure: contactError,
  retry: retryAdmins,
} = useAnswer(() => '/access-contacts', contacts);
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
        <p class="muted">
          Your account has no role yet. An admin assigns it, and you will receive an email when
          access is granted.
        </p>
      </div>
      <AppNote v-if="profile?.confirmedAt || admins?.length">
        <p v-if="profile?.confirmedAt">
          Awaiting approval since {{ showMoment(profile.confirmedAt) }}
        </p>
        <p v-if="admins?.length">
          Admins notified: {{ listed(admins.map((admin) => admin.name)) }}
        </p>
      </AppNote>
      <ErrorNote v-if="profileError || contactError || failure" :retry="[retry, retryAdmins]">{{
        failure || profileError || contactError
      }}</ErrorNote>
      <div class="page-actions">
        <button class="button" type="button" @click="router.push('/')">Check access</button>
        <button class="button" type="button" @click="leave">Sign out</button>
      </div>
    </div>
  </AuthLayout>
</template>
