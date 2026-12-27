<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import { chatOptions } from './answers';
import ChatTabs from './ChatTabs.vue';
import PageHead from '../ui/PageHead.vue';
import ChatRoom from './ChatRoom.vue';
const props = defineProps<{ projectId: string }>();
const route = useRoute();
const agent = ref('');
watch(
  () => route.query['agent'],
  (id) => (agent.value = typeof id === 'string' ? id : ''),
  { immediate: true },
);
const version = computed(() =>
  typeof route.query['config'] === 'string' ? route.query['config'] : '',
);
const { data, failure, readAgain } = useAnswer(
  () =>
    '/projects/' +
    props.projectId +
    '/chat-options' +
    (agent.value ? '?agentId=' + encodeURIComponent(agent.value) : ''),
  chatOptions,
);
watch(
  data,
  (options) => {
    if (!agent.value && options?.agents[0]) agent.value = options.agents[0].id;
  },
  { immediate: true },
);
</script>
<template>
  <template v-if="failure || !data?.agents.length || !agent">
    <PageHead title="Chat" />
    <ChatTabs :project-id :agent-id="agent" />
  </template>
  <ErrorNote v-if="failure"
    >{{ failure
    }}<template #actions
      ><button class="button" @click="readAgain()">Try again</button></template
    ></ErrorNote
  >
  <LoadingState v-else-if="!data" />
  <EmptyState v-else-if="!data.agents.length" title="No agents yet"
    >Add an agent to start a chat.</EmptyState
  >
  <ChatRoom
    v-else-if="agent"
    :key="route.fullPath"
    :project-id="projectId"
    :initial-agent="agent"
    :version="version"
    :options="data"
  />
</template>
