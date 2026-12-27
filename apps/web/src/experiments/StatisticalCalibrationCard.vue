<script setup lang="ts">
import { statisticalCalibrationSchema } from '@goblet/api/statistical-calibration';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import StateBadge from '../ui/StateBadge.vue';
import { effectRows, fixOf, methodWords, simulationWords } from './statistical-calibration-words';

/** How often the comparison is right on the design of a locked experiment. */
const props = defineProps<{ projectId: string; experimentId: string }>();

const READ_AGAIN_MS = 3_000;
const {
  data: calibration,
  failure,
  retry,
} = useAnswer(
  () => `/projects/${props.projectId}/experiments/${props.experimentId}/statistical-calibration`,
  statisticalCalibrationSchema,
  (answer) =>
    answer?.state === 'waiting' || answer?.state === 'not_reachable' ? READ_AGAIN_MS : false,
);
</script>

<template>
  <AppCard title="Statistical calibration">
    <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
    <LoadingState v-else-if="!calibration" />
    <div v-if="calibration" class="stack" aria-live="polite">
      <p v-if="calibration.state === 'waiting'" class="muted">
        Being worked out for the design of this experiment. The run goes on meanwhile.
      </p>
      <AppNote v-else-if="calibration.state === 'not_reachable'" tone="warn">
        <b>Not worked out yet.</b> The grading service, which works it out, is not reachable. It is
        tried again until it answers. The rest of the experiment is not affected.
      </AppNote>
      <p v-else-if="calibration.state === 'too_large'" class="muted">
        Not available. The design is larger than the grading service can simulate.
      </p>
      <template v-else>
        <p>{{ methodWords(calibration) }}</p>
        <p class="muted">{{ simulationWords(calibration) }}</p>
        <DataTable :min-width="420">
          <thead>
            <tr>
              <th scope="col">True effect</th>
              <th scope="col">Detected</th>
              <th scope="col">Reading</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in effectRows(calibration)" :key="row.effect">
              <th scope="row">{{ row.effect }}</th>
              <td>{{ row.detected }}</td>
              <td class="reading">
                <StateBadge :tone="row.tone">{{ row.reading }}</StateBadge>
              </td>
            </tr>
          </tbody>
        </DataTable>
        <p v-if="fixOf(calibration)" class="muted">{{ fixOf(calibration) }}</p>
      </template>
    </div>
  </AppCard>
</template>

<style scoped>
/* A reading is one short phrase, so it stays on its line. */
.reading {
  white-space: nowrap;
}

@media (max-width: 860px) {
  .reading {
    white-space: normal;
  }
}
</style>
