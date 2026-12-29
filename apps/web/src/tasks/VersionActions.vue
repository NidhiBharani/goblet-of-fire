<script setup lang="ts">
import { taskVersionSchema } from '@goblet/api/task';
import { useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { maySend } from './may-send';
import TaskValidation from './TaskValidation.vue';
import RubricTests from './RubricTests.vue';
import SendReview from './SendReview.vue';

/** What is done with the saved version while the draft after it is written: its tests and its review. */
const props = defineProps<{ projectId: string; versionId: string }>();
const session = useSession();
const base = '/projects/' + props.projectId;
const {
  data: task,
  failure,
  readAgain,
  retry,
} = useAnswer(
  () => base + '/task-versions/' + props.versionId,
  taskVersionSchema,
  (v) => (v?.state === 'in_review' ? 3000 : false),
);
</script>
<template>
  <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
  <template v-if="task">
    <TaskValidation v-if="!task.archivedAt" :key="versionId" :project-id :task @ready="readAgain" />
    <RouterLink
      v-if="task.review.reviewId"
      class="link"
      :to="base + '/reviews/' + task.review.reviewId"
      >Open review</RouterLink
    >
    <RubricTests
      v-if="task.criteria.length || task.steps.some((s) => s.criteria.length)"
      :key="versionId"
      :base
      :task
    />
    <AppCard v-if="maySend(session, projectId, task)" title="Review">
      <template #aside>Version {{ task.number }}</template>
      <SendReview :base :task @changed="readAgain" />
    </AppCard>
  </template>
</template>
