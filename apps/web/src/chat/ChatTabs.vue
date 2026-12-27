<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { holds, useSession } from '../access/session';
import PageTabs from '../ui/PageTabs.vue';
const props = defineProps<{ projectId: string; agentId?: string | undefined }>();
const root = '/projects/' + props.projectId;
const session = useSession();
</script>
<template>
  <PageTabs v-if="holds(session, 'agent.view', projectId)" label="Chat and API">
    <RouterLink :to="{ path: root + '/chat', query: { agent: agentId } }">Chat</RouterLink>
    <RouterLink v-if="agentId" :to="root + '/agents/' + agentId + '/api'">API</RouterLink
    ><span v-else aria-disabled="true">API</span>
    <RouterLink :to="{ path: root + '/api', query: { agent: agentId } }">Live configs</RouterLink>
  </PageTabs>
</template>
