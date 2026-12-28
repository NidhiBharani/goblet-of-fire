<script setup lang="ts">
import { agentListSchema } from '@goblet/api/agent';
import { experimentSchema } from '@goblet/api/experiment';
import { configVersionListSchema } from '@goblet/api/config';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import PlannedComparisons from './PlannedComparisons.vue';
import AppCard from '../ui/AppCard.vue';
import ConfigName from '../ui/ConfigName.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import ExperimentFailure from './ExperimentFailure.vue';
import LoadingState from '../ui/LoadingState.vue';
import { configVersionName, counted } from '../ui/words';
import BaselineDifference from './BaselineDifference.vue';
import { useCoverage } from '../configs/coverage';
import { compositionOf } from './config-words';
import CostEstimate from './CostEstimate.vue';
import ExperimentHead from './ExperimentHead.vue';
import OverridesCard from './OverridesCard.vue';
import PlannedConfigs from './PlannedConfigs.vue';
import SavedConfigs from './SavedConfigs.vue';
import SavedSettings from './SavedSettings.vue';

// Reading an experiment does not grant access to the editor's models, adapters or limits.
const props = defineProps<{ projectId: string; experimentId: string; settings?: boolean }>();
const { data: coverage } = useCoverage(props.projectId);
const { data, failure, retry } = useAnswer(
  () => '/projects/' + props.projectId + '/experiments/' + props.experimentId,
  experimentSchema,
);
const {
  data: versions,
  failure: noVersions,
  retry: retryVersions,
} = useAnswer(() => '/projects/' + props.projectId + '/config-versions', configVersionListSchema);
const { data: allAgents } = useAnswer(
  () =>
    data.value?.plan.agentIds?.length ? '/projects/' + props.projectId + '/agents' : undefined,
  agentListSchema,
);
const agents = computed(() =>
  allAgents.value
    ?.filter(({ id }) => data.value?.plan.agentIds?.includes(id))
    .map(({ name }) => name)
    .join(', '),
);
const configs = computed(() => {
  if (!data.value) return [];
  const { plan, review } = data.value;
  const { baselineId, compared } = plan;
  const planned = [
    ...(baselineId ? [{ id: baselineId, label: 'Baseline' }] : []),
    ...compared.map(({ configVersionId, label }) => ({ id: configVersionId, label })),
  ];
  return planned.map(({ id, label }) => {
    const version = versions.value?.find(({ versionId }) => versionId === id);
    return {
      id,
      label,
      version,
      name: version ? configVersionName(version) : '',
      comparison: review.comparisons.find(({ configVersionId }) => configVersionId === id),
    };
  });
});
/** Those with their content, once it is read. The recorded demo has none. */
const readConfigs = computed(() =>
  configs.value.flatMap(({ version, ...one }) => (version ? [{ ...one, version }] : [])),
);
</script>
<template>
  <ExperimentFailure v-if="failure" :project-id :experiment-id :read="!!data" :retry="[retry]">{{
    failure
  }}</ExperimentFailure>
  <LoadingState v-else-if="!data" />
  <template v-else>
    <ExperimentHead :project-id="projectId" :experiment="data" />
    <ErrorNote v-if="noVersions" what="Configs" :retry="retryVersions">{{ noVersions }}</ErrorNote>
    <template v-if="settings">
      <LoadingState v-if="!versions && !noVersions" />
      <SavedConfigs v-else-if="versions" :project-id="projectId" :configs="readConfigs">{{
        configs.length ? 'The settings of the configs were not recorded.' : 'No config chosen.'
      }}</SavedConfigs>
      <SavedSettings :experiment="data" />
    </template>
    <div v-else class="columns">
      <div class="column">
        <AppCard title="Configs">
          <PlannedConfigs v-if="configs.length">
            <tr v-for="({ id, label, name, version, comparison }, place) in configs" :key="id">
              <th scope="row">
                <ConfigName :name="label" :place="place"
                  ><span
                    ><RouterLink
                      class="name"
                      :to="{ name: 'config', params: { projectId, versionId: id } }"
                      >{{ label }}</RouterLink
                    ><span v-if="name !== label" class="muted version">{{ name }}</span></span
                  ></ConfigName
                >
              </th>
              <td>
                {{
                  versions && !version
                    ? 'Not recorded'
                    : compositionOf(version, coverage?.profiles ?? [])
                }}
              </td>
              <td :class="{ difference: comparison }">
                <BaselineDifference v-if="comparison" :comparison="comparison" />
              </td>
            </tr>
          </PlannedConfigs>
          <p v-else class="muted">No config chosen.</p>
        </AppCard>
        <PlannedComparisons :plan="data.plan" :review="data.review" />
        <AppCard title="Hypothesis">
          <p :class="{ muted: !data.plan.hypothesis }">
            {{ data.plan.hypothesis || 'No hypothesis.' }}
          </p>
        </AppCard>
        <AppCard title="Tasks">
          <dl class="values">
            <template v-if="data.taskSetVersion">
              <dt>Task set version</dt>
              <dd>{{ data.taskSetVersion.name }} v{{ data.taskSetVersion.number }}</dd>
            </template>
            <template v-if="agents">
              <dt>Agents</dt>
              <dd>{{ agents }}</dd>
            </template>
            <dt>Main tasks</dt>
            <dd>
              {{ data.review.mainTaskCount }}, {{ counted(data.plan.trialsPerTask.main, 'trial') }}
              each
            </dd>
            <dt>Other tasks</dt>
            <dd>
              <template v-if="data.review.otherTaskCount"
                >{{ data.review.otherTaskCount }},
                {{ counted(data.plan.trialsPerTask.other, 'trial') }} each</template
              >
              <template v-else>None</template>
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
.version {
  display: block;
}

.values {
  --label-width: 130px;
}
</style>
