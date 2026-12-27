<script setup lang="ts">
import { statisticalCalibrationSchema } from '@goblet/api/statistical-calibration';
import ErrorNote from '../access/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';
import StateBadge from '../StateBadge.vue';
import { effectRows, fixOf, methodWords, simulationWords } from './statistical-calibration-words';

/** How often the comparison is right on the design of a locked experiment. */
const props = defineProps<{ projectId: string; experimentId: string }>();

const READ_AGAIN_MS = 3_000;
const { data: calibration, failure } = useAnswer(
  () => `/projects/${props.projectId}/experiments/${props.experimentId}/statistical-calibration`,
  statisticalCalibrationSchema,
  (answer) =>
    answer?.state === 'waiting' || answer?.state === 'not_reachable' ? READ_AGAIN_MS : false,
);
</script>

<template>
  <section class="card stack" aria-labelledby="statistical-calibration">
    <h2 id="statistical-calibration">Statistical calibration</h2>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <div v-if="calibration" class="stack" aria-live="polite">
      <p v-if="calibration.state === 'waiting'" class="muted">
        Being worked out for the design of this experiment. The run goes on meanwhile.
      </p>
      <p v-else-if="calibration.state === 'not_reachable'">
        <StateBadge tone="warn">Not worked out yet</StateBadge>
        The grading service, which works it out, is not reachable. It is tried again until it
        answers. The rest of the experiment is not affected.
      </p>
      <p v-else-if="calibration.state === 'too_large'" class="muted">
        Not available. The design is larger than the grading service can simulate.
      </p>
      <template v-else>
        <p>{{ methodWords(calibration) }}</p>
        <p>{{ simulationWords(calibration) }}</p>
        <div class="scroll">
          <table>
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
                <td>
                  <StateBadge :tone="row.tone">{{ row.reading }}</StateBadge>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="fixOf(calibration)" class="muted">{{ fixOf(calibration) }}</p>
      </template>
    </div>
  </section>
</template>

<style scoped>
table {
  min-width: 420px;
}
</style>
