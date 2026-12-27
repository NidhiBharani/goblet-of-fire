<script setup lang="ts">
import { taskVersionSchema } from '@goblet/api/task';
import type { RubricResult } from '@goblet/contracts';
import { useAnswer } from '../api/use-answer';
import RubricMarks from '../tasks/RubricMarks.vue';
const props = defineProps<{
  projectId: string;
  versionId: string;
  result: RubricResult;
  model?: string | null | undefined;
}>();
const { data: task } = useAnswer(
  () => '/projects/' + props.projectId + '/task-versions/' + props.versionId,
  taskVersionSchema,
);
</script>
<template>
  <RubricMarks :criteria="task?.criteria ?? []" :result :model />
</template>
