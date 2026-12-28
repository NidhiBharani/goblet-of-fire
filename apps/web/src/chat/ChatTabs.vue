<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { holds, useSession } from '../access/session';
import PageTabs from '../ui/PageTabs.vue';
const props = defineProps<{ projectId: string; agentId?: string | undefined }>();
const root = '/projects/' + props.projectId;
const session = useSession();
</script>
<template>
  <PageTabs label="Chat and API">
    <RouterLink v-if="holds(session, 'chat.use', projectId)" :to="root + '/chat'">Chat</RouterLink>
    <RouterLink v-if="holds(session, 'chat.use', projectId)" :to="root + '/playground'"
      >Playground</RouterLink
    >
    <RouterLink v-if="holds(session, 'agent.view', projectId)" :to="root + '/deployments'"
      >Deployments</RouterLink
    >
  </PageTabs>
</template>
