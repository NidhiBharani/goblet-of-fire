<script setup lang="ts">
import { accessRequestSchema } from '@goblet/api/account';
import { z } from 'zod';
import { RouterLink, useRoute } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import { useAction } from '../api/use-action';
import { callApi } from '../api/call-api';
import ErrorNote from '../ui/ErrorNote.vue';
import { contacts } from './answers';
const route = useRoute();
const { data: admins, failure: loadError } = useAnswer(() => '/access-contacts', contacts);
const { run, busy, failure, notice } = useAction();
function ask() {
  return run(async () => {
    const request = accessRequestSchema.safeParse(route.query);
    await callApi('POST', '/access-requests', {
      body: request.success ? request.data : { permission: 'project.view' },
      answer: z.undefined(),
    });
    return 'Access requested. Admins are notified once a day.';
  });
}
</script>
<template>
  <section class="card stack">
    <h1>Permission required</h1>
    <p>Your role does not include this page. These admins can grant access.</p>
    <p v-for="admin in admins" :key="admin.email">{{ admin.name }} {{ admin.email }}</p>
    <ErrorNote v-if="failure || loadError">{{ failure || loadError }}</ErrorNote>
    <p v-if="notice" role="status">{{ notice }}</p>
    <div class="page-actions">
      <button class="button primary" :disabled="busy || !!notice" @click="ask">
        Request access
      </button>
      <RouterLink class="link" to="/">Go to start page</RouterLink>
    </div>
  </section>
</template>
