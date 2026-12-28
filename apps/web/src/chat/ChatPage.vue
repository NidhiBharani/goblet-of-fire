<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import { chatOptions } from './answers';
import ChatRoom from './ChatRoom.vue';
import ChatTabs from './ChatTabs.vue';

const props = defineProps<{ projectId: string }>();
const route = useRoute();
const router = useRouter();
const { data, failure, retry, readAgain } = useAnswer(
  () => '/projects/' + props.projectId + '/chat-options',
  chatOptions,
);
const deployment = computed(() =>
  data.value?.deployments.find((d) => d.id === route.query['deployment']),
);
function choose(event: Event) {
  if (event.target instanceof HTMLSelectElement)
    void router.push({ query: { deployment: event.target.value } });
}
</script>
<template>
  <PageHead title="Chat" />
  <ChatTabs :project-id />
  <ErrorNote v-if="failure" what="Chat deployments" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!data" />
  <EmptyState v-else-if="!data.deployments.length" title="No Chat deployments">
    Try a private conversation in Playground until a Chat deployment is available.
  </EmptyState>
  <template v-else>
    <AppCard>
      <div class="toolbar">
        <FormField v-slot="{ field }" label="Chat deployment">
          <select v-bind="field" :value="deployment?.id ?? ''" @change="choose">
            <option value="" disabled>Choose a deployment</option>
            <option v-for="d in data.deployments" :key="d.id" :value="d.id">{{ d.name }}</option>
          </select>
        </FormField>
        <template v-if="deployment">
          <b>{{ deployment.configName }}</b>
          <StateBadge v-if="deployment.enabled" tone="good" sign="live">Enabled</StateBadge>
          <StateBadge v-else tone="neutral">Disabled</StateBadge>
        </template>
        <button class="button" @click="readAgain()">Refresh</button>
      </div>
    </AppCard>
    <ErrorNote v-if="route.query['deployment'] && !deployment"
      >Choose an available Chat deployment.</ErrorNote
    >
    <ChatRoom
      v-if="deployment"
      :key="deployment.id"
      :project-id
      :deployment
      :options="data"
      @refresh="readAgain()"
    />
  </template>
</template>
