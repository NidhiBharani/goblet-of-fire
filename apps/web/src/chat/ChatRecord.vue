<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import { conversation } from './answers';

/** One earlier chat to read, reached from an item it depends on. */
const props = defineProps<{ projectId: string; chatId: string }>();
const { data, failure, retry } = useAnswer(
  () => '/projects/' + props.projectId + '/chats/' + props.chatId,
  conversation,
);
</script>

<template>
  <PageHead title="Chat record">
    <template #breadcrumb>
      <RouterLink
        v-if="data?.deploymentId"
        :to="{ path: `/projects/${projectId}/chat`, query: { deployment: data.deploymentId } }"
        >Chat · {{ data.deploymentName }}</RouterLink
      >
      <RouterLink v-else-if="data" :to="`/projects/${projectId}/playground`">Playground</RouterLink>
      / Chat record
    </template>
    <span v-if="data" class="muted"
      >{{ data.config.name }} {{ data.config.version ? `v${data.config.version}` : '' }}</span
    >
  </PageHead>
  <ErrorNote v-if="failure" what="Chat record" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!data" />
  <AppCard v-for="group in data?.sessions" :key="group.id" :title="'Session ' + group.number">
    <p v-if="!group.replies.length" class="muted">No messages</p>
    <dl v-for="reply in group.replies" :key="reply.id" class="values">
      <dt>Message</dt>
      <dd class="quoted">{{ reply.text }}</dd>
      <dt>Reply</dt>
      <dd>
        <AppNote v-if="reply.failed" tone="bad">The harness could not finish this reply.</AppNote>
        <span v-else-if="reply.reply === null" class="muted">Reply in progress</span>
        <p v-else class="quoted">{{ reply.reply || 'Empty reply' }}</p>
      </dd>
    </dl>
  </AppCard>
</template>

<style scoped>
dl {
  --label-width: 72px;
}

dt {
  /* In line with the text in its box. */
  padding-top: 9px;
}
</style>
