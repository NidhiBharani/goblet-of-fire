<script setup lang="ts">
import { experimentSchema } from '@goblet/api/experiment';
import { RouterLink } from 'vue-router';
import { holds, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ExperimentFailure from './ExperimentFailure.vue';
import LoadingState from '../ui/LoadingState.vue';
import ExperimentHead from './ExperimentHead.vue';
import JudgeReliabilityCard from './JudgeReliabilityCard.vue';
import RepeatPreview from './RepeatPreview.vue';
import ScoreVersions from './ScoreVersions.vue';
import SettingsAppliedCard from './SettingsAppliedCard.vue';
import StatisticalCalibrationCard from './StatisticalCalibrationCard.vue';

const session = useSession();
const props = defineProps<{ projectId: string; experimentId: string }>();
const {
  data: experiment,
  failure,
  retry,
} = useAnswer(
  () => `/projects/${props.projectId}/experiments/${props.experimentId}`,
  experimentSchema,
);
</script>

<template>
  <ExperimentFailure
    v-if="failure"
    :project-id
    :experiment-id
    :read="!!experiment"
    :retry="[retry]"
    >{{ failure }}</ExperimentFailure
  >
  <LoadingState v-else-if="!experiment" />
  <template v-if="experiment">
    <ExperimentHead :project-id="projectId" :experiment="experiment" />
    <AppNote v-if="!experiment.lock">The run has not started.</AppNote>
    <template v-else>
      <div class="columns even">
        <div class="column">
          <StatisticalCalibrationCard
            v-if="!experiment.demo"
            :project-id="projectId"
            :experiment-id="experimentId"
          />
          <AppCard title="Reproduce run">
            <template v-if="experiment.repeatChanges.length && experiment.repeatedFrom">
              <h3>Changes from {{ experiment.repeatedFrom.name }}</h3>
              <ul>
                <li v-for="change in experiment.repeatChanges" :key="change">{{ change }}</li>
              </ul>
            </template>
            <template v-if="experiment.repeats.length">
              <h3>Repeats</h3>
              <div class="rows">
                <div v-for="repeat in experiment.repeats" :key="repeat.id">
                  <RouterLink
                    class="name"
                    :to="{
                      name: 'experiment-validity',
                      params: { projectId, experimentId: repeat.id },
                    }"
                    >{{ repeat.name }}</RouterLink
                  >
                  <p v-for="change in repeat.repeatChanges" :key="change" class="muted">
                    {{ change }}
                  </p>
                </div>
              </div>
            </template>
            <RepeatPreview
              v-if="holds(session, 'experiment.run', projectId)"
              :key="experimentId"
              :project-id
              :experiment-id
            />
            <AppNote v-else locked>Running again requires permission to start experiments.</AppNote>
          </AppCard>
        </div>
        <div v-if="!experiment.demo" class="column">
          <SettingsAppliedCard
            :key="experimentId"
            :project-id
            :experiment-id
            :plan="experiment.plan"
          />
          <JudgeReliabilityCard :project-id :experiment-id />
        </div>
      </div>
      <ScoreVersions :key="experimentId" :experiment :project-id />
    </template>
  </template>
</template>

<style scoped>
h3 {
  color: var(--muted);
  font-weight: 500;
}

ul {
  margin: 0;
  padding-left: 16px;
}
</style>
