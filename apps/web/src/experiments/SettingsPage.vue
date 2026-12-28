<script setup lang="ts">
import type { Estimate } from '@goblet/api/estimate';
import type { PlanReview } from '@goblet/api/plan-review';
import { resetSettings, sayUsd } from '@goblet/api/plan-settings';
import FigureStrip from '../ui/FigureStrip.vue';
import SaveSetup from './SaveSetup.vue';
import SavedConfigs from './SavedConfigs.vue';
import type { ConfigVersionAnswer } from '@goblet/api/config';
import type { Plan } from '@goblet/api/plan';
import { ref } from 'vue';
import DuplicateDialog from './DuplicateDialog.vue';
import { labelPlan } from './plan-labels';
import { sayDuration, sayTokens } from './estimate-words';
import { holds, useSession } from '../access/session';
import SavedPlan from './SavedPlan.vue';
import ExperimentDraft from './ExperimentDraft.vue';
import SettingsForm from './SettingsForm.vue';

const session = useSession();
const copying = ref(false);
function columns(plan: Plan, versions: ConfigVersionAnswer[], review: PlanReview) {
  const labels = labelPlan(plan);
  const byId = new Map(versions.map((v) => [v.versionId, v]));
  const comparisons = new Map(
    review.comparisons
      .filter((c) => c.referenceId === plan.baselineId)
      .map((c) => [c.configVersionId, c]),
  );
  return [plan.baselineId, ...plan.compared.map((c) => c.configVersionId)].flatMap((id) => {
    const version = id && byId.get(id);
    return id && version
      ? [
          {
            version,
            id,
            label: labels.name(id),
            name: version.name,
            comparison: comparisons.get(id),
          },
        ]
      : [];
  });
}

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
    v-if="!holds(session, 'experiment.run', projectId) || !holds(session, 'config.view', projectId)"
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
      <SavedConfigs :project-id :configs="columns(draft.plan, changedVersions, review)"
        >Choose model and harness configs on the Plan tab.</SavedConfigs
      >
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
      <SaveSetup
        v-if="mayChange && holds(session, 'config.edit', projectId)"
        :key="experimentId"
        :matrix="!!draft.plan.matrix"
        :project-id
        :experiment-id
        :disabled="changed || busy"
      />
      <div class="page-actions">
        <button
          v-if="draft.plan.matrix"
          class="button"
          type="button"
          :disabled="busy || changed"
          @click="copying = true"
        >
          Copy experiment
        </button>
        <button
          v-if="mayChange"
          class="button"
          type="button"
          :disabled="busy || review.overrides.length === 0"
          @click="draft.plan = resetSettings(draft.plan, parts)"
        >
          Reset all
        </button>
      </div>
      <DuplicateDialog v-if="copying" :project-id :experiment-id @close="copying = false" />
    </template>
  </ExperimentDraft>
</template>
