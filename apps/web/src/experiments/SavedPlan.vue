<script setup lang="ts">
import { experimentSchema } from '@goblet/api/experiment';
import type { Plan } from '@goblet/api/plan';
import { nameOfSetting } from '@goblet/api/plan-settings';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import ConfigName from '../ui/ConfigName.vue';
import ExperimentFailure from './ExperimentFailure.vue';
import LoadingState from '../ui/LoadingState.vue';
import { counted, inWords } from '../ui/words';
import CostEstimate from './CostEstimate.vue';
import ExperimentHead from './ExperimentHead.vue';
import OverridesCard from './OverridesCard.vue';

const inspection = ['traceDetail', 'retainedFiles', 'suggestFailureCauses'] as const;
function sayInspection(value: Plan['inspection'][keyof Plan['inspection']]): string {
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  return inWords(value);
}
// Reading an experiment does not grant access to the editor's models, adapters or limits.
const props = defineProps<{ projectId: string; experimentId: string; settings?: boolean }>();
const { data, failure, retry } = useAnswer(
  () => '/projects/' + props.projectId + '/experiments/' + props.experimentId,
  experimentSchema,
);
const configs = computed(() => {
  if (!data.value) return [];
  const { baselineId, compared } = data.value.plan;
  return [
    ...(baselineId ? [{ id: baselineId, label: 'Baseline' }] : []),
    ...compared.map(({ configVersionId, label }) => ({ id: configVersionId, label })),
  ];
});
</script>
<template>
  <ExperimentFailure v-if="failure" :project-id :experiment-id :read="!!data" :retry="[retry]">{{
    failure
  }}</ExperimentFailure>
  <LoadingState v-else-if="!data" />
  <template v-else>
    <ExperimentHead :project-id="projectId" :experiment="data" />
    <AppCard v-if="settings" title="Settings">
      <dl class="values">
        <template v-for="key in inspection" :key="key">
          <dt>{{ nameOfSetting(key) }}</dt>
          <dd>
            {{ sayInspection(data.plan.inspection[key]) }}
            <p class="muted">{{ inWords(data.review.settings[key].source) }}</p>
          </dd>
        </template>
        <dt>Rubric pass mark</dt>
        <dd>
          {{
            data.plan.analysis.rubricPassMark === null
              ? 'Each task’s own'
              : data.plan.analysis.rubricPassMark + '%'
          }}
        </dd>
        <dt>Judge</dt>
        <dd>
          {{
            data.plan.analysis.judgeModelEntryId ? 'Chosen for this experiment' : 'Platform default'
          }}
        </dd>
        <dt>Confidence level</dt>
        <dd>{{ data.plan.analysis.confidenceLevel }}%</dd>
        <dt>Time limit</dt>
        <dd>{{ counted(data.plan.execution.timeLimitMinutes, 'minute') }}</dd>
        <dt>Concurrent trials</dt>
        <dd>{{ data.plan.execution.concurrentTrials }}</dd>
        <dt>Processors</dt>
        <dd>{{ data.plan.execution.processors }}</dd>
        <dt>Memory</dt>
        <dd>{{ data.plan.execution.memoryGb }} GB</dd>
        <dt>Disk</dt>
        <dd>{{ data.plan.execution.diskGb }} GB</dd>
      </dl>
    </AppCard>
    <div v-else class="columns">
      <div class="column">
        <AppCard title="Configs">
          <ul class="rows">
            <li v-for="({ id, label }, place) in configs" :key="id">
              <ConfigName :name="label" :place="place"
                ><RouterLink
                  class="name"
                  :to="{ name: 'config', params: { projectId, versionId: id } }"
                  >{{ label }}</RouterLink
                ></ConfigName
              >
            </li>
          </ul>
          <p v-if="!configs.length" class="muted">No config chosen.</p>
        </AppCard>
        <AppCard title="Hypothesis">
          <p :class="{ muted: !data.plan.hypothesis }">
            {{ data.plan.hypothesis || 'No hypothesis.' }}
          </p>
        </AppCard>
        <AppCard title="Tasks">
          <dl class="values">
            <dt>Main tasks</dt>
            <dd>
              {{ data.review.mainTaskCount }}, {{ counted(data.plan.trialsPerTask.main, 'trial') }}
              each
            </dd>
            <dt>Other tasks</dt>
            <dd>
              {{ data.review.otherTaskCount }},
              {{ counted(data.plan.trialsPerTask.other, 'trial') }} each
            </dd>
          </dl>
        </AppCard>
      </div>
      <div class="column">
        <CostEstimate v-if="data.estimate" :plan="data.plan" :estimate="data.estimate" />
        <OverridesCard :overrides="data.review.overrides" />
      </div>
    </div>
  </template>
</template>

<style scoped>
.values {
  --label-width: 130px;
}
</style>
