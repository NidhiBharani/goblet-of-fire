<script setup lang="ts">
import type { Estimate } from '@goblet/api/estimate';
import type { PlanReview } from '@goblet/api/plan-review';
import { resetSettings, sayUsd } from '@goblet/api/plan-settings';
import FigureStrip from '../ui/FigureStrip.vue';
import SaveSetup from './SaveSetup.vue';
import ConfigsUnderTest from './ConfigsUnderTest.vue';
import { sayDuration, sayTokens } from './estimate-words';
import { holds, useSession } from '../access/session';
import SavedPlan from './SavedPlan.vue';
import ExperimentDraft from './ExperimentDraft.vue';
import SettingsForm from './SettingsForm.vue';

const session = useSession();

function figuresOf(review: PlanReview, estimate: Estimate | null) {
  const cost = estimate?.configs.length ? estimate.costUsd : null;
  return [
    { name: 'Trials', value: review.trialCount.toLocaleString('en') },
    {
      name: 'Estimated cost',
      value: cost === null ? 'Unknown' : sayUsd(cost),
      note: sayTokens(estimate?.tokens ?? 0),
    },
    { name: 'Estimated duration', value: sayDuration(estimate?.seconds ?? 0) },
    { name: 'Overrides', value: String(review.overrides.length) },
  ];
}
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
    :project-id="projectId"
    :experiment-id="experimentId"
    note="These settings apply to this experiment only."
  >
    <template #default="{ draft, parts, review, estimate, changedVersions, budget }"
      ><FigureStrip :figures="figuresOf(review, estimate)" />
      <ConfigsUnderTest
        v-model:changes="draft.configChanges"
        :project-id="projectId"
        :plan="draft.plan"
        :parts="parts"
        :comparisons="review.comparisons"
      />
      <SettingsForm
        v-model:plan="draft.plan"
        :configs="changedVersions"
        :basis="parts"
        :limits="parts.limits"
        :review="review"
        :budget-left-usd="budget?.leftUsd"
      />
    </template>
    <template #after="{ draft, parts, review, mayChange, changed, busy }">
      <SaveSetup :key="experimentId" :project-id :experiment-id :disabled="changed || busy"
        ><button
          v-if="mayChange"
          class="button"
          type="button"
          :disabled="busy || review.overrides.length === 0"
          @click="draft.plan = resetSettings(draft.plan, parts)"
        >
          Reset all
        </button></SaveSetup
      >
    </template>
  </ExperimentDraft>
</template>
