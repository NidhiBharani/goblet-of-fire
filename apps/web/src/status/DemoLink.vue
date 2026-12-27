<script setup lang="ts">
import { computed } from 'vue';
import { experimentListSchema } from '@goblet/api/experiment';
import { useAnswer } from '../api/use-answer';
import ErrorNote from '../ui/ErrorNote.vue';
const props = defineProps<{ projectId: string }>();
const { data, failure } = useAnswer(
  () => '/projects/' + props.projectId + '/experiments',
  experimentListSchema,
);
const demo = computed(() => data.value?.find((experiment) => experiment.demo));
</script>
<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <RouterLink
    v-else-if="demo"
    class="button"
    :to="{ name: 'experiment-results', params: { projectId, experimentId: demo.id } }"
    >Open demo experiment</RouterLink
  >
</template>
