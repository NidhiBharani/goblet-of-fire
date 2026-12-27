<script setup lang="ts">
import { taskVersionSchema } from '@goblet/api/task';
import { useAnswer } from '../api/use-answer';
import { holds, useSession } from '../access/session';
import ErrorNote from '../ui/ErrorNote.vue';
import SendReview from './SendReview.vue';
import RubricTests from './RubricTests.vue';
const props = defineProps<{ projectId: string; versionId: string }>();
const session = useSession();
const base = '/projects/' + props.projectId;
const {
  data: task,
  failure,
  readAgain,
} = useAnswer(
  () => base + '/task-versions/' + props.versionId,
  taskVersionSchema,
  (v) => (v?.state === 'in_review' ? 3000 : false),
);
</script>
<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <template v-if="task">
    <RubricTests v-if="task.criteria.length" :base :task />
    <SendReview
      v-if="
        task.reviewMode !== 'none' &&
        ['draft', 'in_review'].includes(task.state) &&
        holds(session, 'review.assign', projectId, task.authorId)
      "
      :base
      :task
      @changed="readAgain"
    />
  </template>
</template>
