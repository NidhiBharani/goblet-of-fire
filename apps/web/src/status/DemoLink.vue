<script setup lang="ts">
import { experimentListSchema } from '@goblet/api/experiment';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
const props = defineProps<{ projectId: string }>();
const { data, failure } = useAnswer(
  () => '/projects/' + props.projectId + '/experiments',
  experimentListSchema,
);
</script>
<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <RouterLink
    v-else-if="data?.[0]?.demo"
    class="button"
    :to="{ name: 'experiment-results', params: { projectId, experimentId: data[0].id } }"
    >Open demo experiment</RouterLink
  >
</template>
