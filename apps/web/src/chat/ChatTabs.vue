<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { holds, useSession } from '../access/session';
import PageTabs from '../ui/PageTabs.vue';
const props = defineProps<{ projectId: string }>();
const root = '/projects/' + props.projectId;
const session = useSession();
</script>
<template>
  <PageTabs label="Chat and API">
    <RouterLink v-if="holds(session, 'chat.use', projectId)" :to="root + '/chat'">Chat</RouterLink>
    <RouterLink v-if="holds(session, 'chat.use', projectId)" :to="root + '/playground'"
      >Playground</RouterLink
    >
    <template v-if="holds(session, 'deployment.view', projectId)">
      <RouterLink :to="root + '/chat-deployments'">Chat Deployments</RouterLink>
      <RouterLink :to="root + '/api-deployments'">API Deployments</RouterLink>
    </template>
  </PageTabs>
</template>
