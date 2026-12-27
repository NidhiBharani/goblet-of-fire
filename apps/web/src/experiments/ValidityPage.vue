<script setup lang="ts">
import LoadingState from '../ui/LoadingState.vue';
import { experimentSchema } from '@goblet/api/experiment';
import ErrorNote from '../ui/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';
import ExperimentHead from './ExperimentHead.vue';
import StatisticalCalibrationCard from './StatisticalCalibrationCard.vue';

const props = defineProps<{ projectId: string; experimentId: string }>();
const { data: experiment, failure } = useAnswer(
  () => `/projects/${props.projectId}/experiments/${props.experimentId}`,
  experimentSchema,
);
</script>

<template>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!experiment" />
  <template v-if="experiment">
    <ExperimentHead :project-id="projectId" :experiment="experiment" />
    <p v-if="!experiment.lock" class="card">The run has not started.</p>
    <div v-else class="cards">
      <StatisticalCalibrationCard :project-id="projectId" :experiment-id="experimentId" />
    </div>
  </template>
</template>

<style scoped>
.cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
  gap: 14px;
}

@media (max-width: 1100px) {
  .cards {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
