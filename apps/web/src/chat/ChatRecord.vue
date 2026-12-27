<script setup lang="ts">
import { useAnswer } from '../api/use-answer';
import PageHead from '../ui/PageHead.vue';
import AppCard from '../ui/AppCard.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { conversation } from './answers';
const props = defineProps<{ projectId: string; chatId: string }>();
const { data, failure } = useAnswer(
  () => '/projects/' + props.projectId + '/chats/' + props.chatId,
  conversation,
);
</script>
<template>
  <PageHead title="Chat"
    ><span v-if="data" class="muted">{{ data.config.name }}</span></PageHead
  >
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <AppCard v-for="group in data?.sessions" :key="group.id" :title="'Session ' + group.number">
    <div v-for="reply in group.replies" :key="reply.id">
      <p class="quoted">{{ reply.text }}</p>
      <p>{{ reply.reply ?? (reply.failed ? 'Failed' : 'Waiting') }}</p>
    </div>
  </AppCard>
</template>
