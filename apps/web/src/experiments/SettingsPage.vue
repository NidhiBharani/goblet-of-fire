<script setup lang="ts">
import ConfigsUnderTest from './ConfigsUnderTest.vue';
import { holds, useSession } from '../access/session';
import SavedPlan from './SavedPlan.vue';
import ExperimentDraft from './ExperimentDraft.vue';
import SettingsForm from './SettingsForm.vue';

const session = useSession();
defineProps<{ projectId: string; experimentId: string }>();
</script>

<template>
  <SavedPlan
    v-if="!holds(session, 'experiment.run', projectId)"
    :project-id="projectId"
    :experiment-id="experimentId"
    settings
  />
  <ExperimentDraft
    v-else
    v-slot="{ draft, parts, review, changedVersions }"
    :project-id="projectId"
    :experiment-id="experimentId"
  >
    <ConfigsUnderTest
      :project-id="projectId"
      v-model:changes="draft.configChanges"
      :plan="draft.plan"
      :parts="parts"
      :comparisons="review.comparisons"
    />
    <SettingsForm
      :configs="changedVersions"
      v-model:plan="draft.plan"
      :basis="parts"
      :limits="parts.limits"
      :review="review"
    />
  </ExperimentDraft>
</template>
