<script setup lang="ts">
import type { ConfigVersionAnswer } from '@goblet/api/config';
import type { Estimate } from '@goblet/api/estimate';
import ModelPrice from './ModelPrice.vue';
import CostEstimate from './CostEstimate.vue';
import SpendingCapField from './SpendingCapField.vue';
import SettingRow from './SettingRow.vue';
import { holds, useSession } from '../access/session';
import SavedPlan from './SavedPlan.vue';
import ExperimentDraft from './ExperimentDraft.vue';
import OverridesCard from './OverridesCard.vue';
import PlanConfigs from './PlanConfigs.vue';
import PlanTasks from './PlanTasks.vue';
import PresetCard from './PresetCard.vue';
import ReadinessChecks from './ReadinessChecks.vue';
import SampleSizeCard from './SampleSizeCard.vue';
import AppCard from '../ui/AppCard.vue';
import FormField from '../ui/FormField.vue';

const session = useSession();
defineProps<{ projectId: string; experimentId: string }>();

function pricedModels(estimate: Estimate, versions: ConfigVersionAnswer[]) {
  const ids = new Set(estimate.configs.map((one) => one.modelEntryId));
  return new Map(
    versions.filter((one) => ids.has(one.modelEntryId)).map((one) => [one.modelEntryId, one.model]),
  );
}
</script>

<template>
  <SavedPlan
    v-if="!holds(session, 'experiment.run', projectId)"
    :project-id="projectId"
    :experiment-id="experimentId"
  />
  <ExperimentDraft
    v-else
    v-slot="{ draft, parts, changedVersions, review, estimate, mayChange }"
    :project-id="projectId"
    :experiment-id="experimentId"
    note="The plan locks when the run starts."
  >
    <PresetCard v-model:plan="draft.plan" :review="review" />
    <div class="columns">
      <div class="column">
        <PlanConfigs
          v-model:plan="draft.plan"
          :versions="changedVersions"
          :changes="draft.configChanges"
          :comparisons="review.comparisons"
        />
        <AppCard title="Name and hypothesis">
          <FormField v-slot="{ field }" label="Name">
            <input
              v-bind="field"
              v-model="draft.name"
              required
              maxlength="120"
              autocomplete="off"
            />
          </FormField>
          <FormField v-slot="{ field }" label="Expected outcome">
            <textarea v-bind="field" v-model="draft.plan.hypothesis" rows="2" maxlength="5000" />
          </FormField>
        </AppCard>
        <PlanTasks
          v-model:plan="draft.plan"
          :agents="parts.agents"
          :tasks="parts.tasks"
          :review="review"
        />
        <ReadinessChecks :items="review.readiness" />
      </div>
      <div class="column">
        <SampleSizeCard
          :key="experimentId"
          v-model:plan="draft.plan"
          :project-id="projectId"
          :main-task-count="review.mainTaskCount"
          :may-change="mayChange"
        />
        <CostEstimate v-if="estimate" :plan="draft.plan" :estimate>
          <div>
            <SettingRow
              setting="spendingCap"
              :review="review"
              @reset="draft.plan.execution.spendingCap = review.settings.spendingCap.reset.value"
            >
              <SpendingCapField v-model="draft.plan.execution.spendingCap" />
            </SettingRow>
          </div>
          <template v-if="estimate.configs.length">
            <ModelPrice
              v-for="[id, name] in pricedModels(estimate, changedVersions)"
              :key="experimentId + id"
              v-model="draft.plan.prices"
              :id
              :name
            />
            <p class="muted">Without both prices of a model, only a cap in tokens holds.</p>
          </template>
        </CostEstimate>
        <OverridesCard :overrides="review.overrides" />
      </div>
    </div>
  </ExperimentDraft>
</template>
