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
  <ExperimentDraft v-else :project-id="projectId" :experiment-id="experimentId">
    <template #default="{ draft, parts, changedVersions, review, estimate }">
      <section class="card field" aria-labelledby="name-heading">
        <h2 id="name-heading">Name</h2>
        <input
          v-model="draft.name"
          aria-labelledby="name-heading"
          required
          maxlength="120"
          autocomplete="off"
        />
      </section>
      <PresetCard v-model:plan="draft.plan" :review="review" />
      <PlanConfigs
        v-model:plan="draft.plan"
        :versions="changedVersions"
        :changes="draft.configChanges"
        :comparisons="review.comparisons"
      />
      <section class="card field" aria-labelledby="hypothesis-heading">
        <h2 id="hypothesis-heading">Hypothesis</h2>
        <label for="hypothesis">Expected outcome</label>
        <textarea id="hypothesis" v-model="draft.plan.hypothesis" rows="2" maxlength="5000" />
      </section>
      <PlanTasks
        v-model:plan="draft.plan"
        :agents="parts.agents"
        :tasks="parts.tasks"
        :review="review"
      />
      <CostEstimate v-if="estimate" :plan="draft.plan" :estimate>
        <SettingRow
          setting="spendingCap"
          :review="review"
          @reset="draft.plan.execution.spendingCap = review.settings.spendingCap.reset.value"
        >
          <SpendingCapField v-model="draft.plan.execution.spendingCap" />
        </SettingRow>
        <p v-if="estimate.configs.length" class="muted">
          Model prices in dollars per million tokens. Enter both prices or leave both blank for a
          token cap.
        </p>
        <ModelPrice
          v-for="[id, name] in pricedModels(estimate, changedVersions)"
          :id
          :name
          :key="experimentId + id"
          v-model="draft.plan.prices"
        />
      </CostEstimate>
    </template>
    <!-- Outside the draft's form, as an unfinished question to the planner stops no saving. -->
    <template #after="{ draft, review, mayChange, busy }">
      <SampleSizeCard
        :key="experimentId"
        v-model:plan="draft.plan"
        :project-id="projectId"
        :main-task-count="review.mainTaskCount"
        :may-change="mayChange"
        :busy="busy"
      />
      <ReadinessChecks :items="review.readiness" />
      <OverridesCard :overrides="review.overrides" />
    </template>
  </ExperimentDraft>
</template>

<style scoped>
.field h2 {
  margin-bottom: 8px;
}
</style>
