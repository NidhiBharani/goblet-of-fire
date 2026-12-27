<script setup lang="ts">
import { RouterView, useRoute } from 'vue-router';
import UnavailablePage from './access/UnavailablePage.vue';
import { unavailable } from './router';
import AppShell from './shell/AppShell.vue';

const route = useRoute();
</script>

<template>
  <UnavailablePage v-if="unavailable" :reason="unavailable" />
  <RouterView v-else-if="route.meta.bare" :key="route.path" />
  <AppShell v-else><RouterView :key="String(route.params['projectId'] ?? '')" /></AppShell>
</template>
