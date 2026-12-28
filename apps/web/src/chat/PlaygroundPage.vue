<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import { chatOptions } from './answers';
import ChatRoom from './ChatRoom.vue';
import ChatTabs from './ChatTabs.vue';

const props = defineProps<{ projectId: string }>();
const route = useRoute();
const version = computed(() => {
  const id = route.query['version'] ?? route.query['config'];
  return typeof id === 'string' ? id : '';
});
const { data, failure, retry } = useAnswer(
  () => '/projects/' + props.projectId + '/chat-options',
  chatOptions,
);
</script>
<template>
  <template v-if="failure || !data">
    <PageHead title="Playground" />
    <ChatTabs :project-id />
    <ErrorNote v-if="failure" what="Playground" :retry>{{ failure }}</ErrorNote>
    <LoadingState v-else />
  </template>
  <ChatRoom v-else :key="route.fullPath" :project-id :version :options="data" />
</template>
