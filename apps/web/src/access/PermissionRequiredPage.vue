<script setup lang="ts">
import { accessRequestSchema } from '@goblet/api/account';
import { z } from 'zod';
import { RouterLink, useRoute } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import { useAction } from '../api/use-action';
import { callApi } from '../api/call-api';
import ActionNote from '../ui/ActionNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { contacts } from './answers';
const route = useRoute();
const { data: admins, failure: loadError, retry } = useAnswer(() => '/access-contacts', contacts);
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
    <div>
      <h1>Permission required</h1>
      <p class="muted">Your role does not include this page. These admins can grant access.</p>
    </div>
    <ul v-if="admins?.length" class="rows" aria-label="Admins">
      <li v-for="admin in admins" :key="admin.name + (admin.email ?? '')" class="split">
        <b>{{ admin.name }}</b>
        <a v-if="admin.email" class="link" :href="'mailto:' + admin.email">{{ admin.email }}</a>
      </li>
    </ul>
    <ErrorNote v-if="loadError" :retry>{{ loadError }}</ErrorNote>
    <ActionNote :failure="failure" :notice="notice" />
    <div class="page-actions">
      <button class="button primary" :disabled="busy || !!notice" @click="ask">
        Request access
      </button>
      <RouterLink class="button" to="/">Go to start page</RouterLink>
    </div>
  </section>
</template>

<style scoped>
.card {
  max-width: 440px;
}
</style>
