<script setup lang="ts">
import ScoreVersions from './ScoreVersions.vue';
import { RouterLink } from 'vue-router';
import { holds, useSession } from '../access/session';
import RepeatPreview from './RepeatPreview.vue';
import LoadingState from '../ui/LoadingState.vue';
import { experimentSchema } from '@goblet/api/experiment';
import ErrorNote from '../ui/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';
import ExperimentHead from './ExperimentHead.vue';
import StatisticalCalibrationCard from './StatisticalCalibrationCard.vue';

const session = useSession();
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
      <ScoreVersions :key="experimentId" :experiment :project-id />
      <StatisticalCalibrationCard :project-id="projectId" :experiment-id="experimentId" />
      <section class="card stack" aria-labelledby="reproduce">
        <h2 id="reproduce">Reproduce run</h2>
        <p v-for="change in experiment.repeatChanges" :key="change">{{ change }}</p>
        <template v-if="experiment.repeats.length">
          <h3>Repeats</h3>
          <div v-for="repeat in experiment.repeats" :key="repeat.id">
            <RouterLink
              class="link"
              :to="{ name: 'experiment-validity', params: { projectId, experimentId: repeat.id } }"
              >{{ repeat.name }}</RouterLink
            >
            <p v-for="change in repeat.repeatChanges" :key="change">{{ change }}</p>
          </div>
        </template>
        <RepeatPreview
          v-if="holds(session, 'experiment.run', projectId)"
          :key="experimentId"
          :project-id
          :experiment-id
        />
        <p v-else class="muted">Running again requires permission to start experiments.</p>
      </section>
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
