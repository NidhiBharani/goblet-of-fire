<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import AppNote from '../ui/AppNote.vue';
import CopyButton from '../ui/CopyButton.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import { configVersionName } from '../ui/words';
import ApiAccess from './ApiAccess.vue';
import ApiSamples from './ApiSamples.vue';
import ChatTabs from './ChatTabs.vue';
import { deployments, selection } from './deployments';

const props = defineProps<{ projectId: string; deploymentId?: string; agentId?: string }>();
const session = useSession();
const root = computed(() => '/projects/' + props.projectId);
const { data, failure, retry } = useAnswer(() => root.value + '/deployments', deployments);
const api = computed(() =>
  data.value?.find(
    (d) =>
      d.channel === 'api' &&
      (props.deploymentId ? d.id === props.deploymentId : d.legacyAgentId === props.agentId),
  ),
);
const version = computed(() => api.value && selection(api.value)?.version);
const address = computed(
  () => window.location.origin + '/api/v1/deployments/' + (api.value?.id ?? '') + '/chat',
);
const create = ref(false);
watch(
  () => api.value?.id,
  () => {
    create.value = false;
  },
);
</script>
<template>
  <PageHead title="API access">
    <template v-if="api" #breadcrumb>
      <RouterLink class="link" :to="{ path: root + '/deployments', query: { deployment: api.id } }"
        >Deployment settings</RouterLink
      >
    </template>
    <template v-if="api">
      <span>{{ api.name }}</span>
      <StateBadge v-if="api.enabled" tone="good" sign="live">Enabled</StateBadge>
      <StateBadge v-else tone="neutral">Disabled</StateBadge>
      <span class="muted">{{ version ? configVersionName(version) : 'No version selected' }}</span>
    </template>
    <template #actions>
      <button v-if="api" class="button primary" @click="create = true">Create key</button>
    </template>
  </PageHead>
  <ChatTabs :project-id="projectId" />
  <ErrorNote v-if="failure" what="API access" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!data" />
  <EmptyState v-else-if="!api" title="API deployment unavailable">
    Open Deployments to choose an API deployment in this project.
  </EmptyState>
  <template v-else>
    <AppNote v-if="!api.enabled" tone="warn"
      >This deployment accepts no messages until enabled. Existing keys keep their
      permissions.</AppNote
    >
    <section class="card address" aria-label="API address">
      <span class="mono"
        >POST <code class="mono">{{ address }}</code></span
      >
      <CopyButton :text="address" />
    </section>
    <div :key="api.id" class="columns">
      <div class="column"><ApiSamples :address :version /></div>
      <div class="column">
        <ApiAccess
          v-model="create"
          :root
          :path="root + '/deployments/' + api.id"
          :may-detail="holds(session, 'chat.details', projectId)"
        />
      </div>
    </div>
  </template>
</template>
<style scoped>
.address {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 7px 8px 7px 14px;
}
/* The access table has a column for keys, which two thirds and a third leave no room for. */
@media (min-width: 861px) {
  .columns {
    grid-template-columns: minmax(0, 1fr) minmax(0, 400px);
  }
}
code {
  overflow-wrap: anywhere;
}
</style>
