<script setup lang="ts">
import { computed } from 'vue';
import { experimentListSchema } from '@goblet/api/experiment';
import { useAnswer } from '../api/use-answer';
/** Opens the results of the demo, or the list it is in when the demo itself could not be found. */
const props = defineProps<{ projectId: string }>();
const { data, failure } = useAnswer(
  () => '/projects/' + props.projectId + '/experiments',
  experimentListSchema,
);
const demo = computed(() => data.value?.find((experiment) => experiment.demo));
</script>
<template>
  <RouterLink
    v-if="demo || failure"
    class="button"
    :to="
      demo
        ? { name: 'experiment-results', params: { projectId, experimentId: demo.id } }
        : `/projects/${projectId}/experiments`
    "
    >Open demo experiment</RouterLink
  >
</template>
