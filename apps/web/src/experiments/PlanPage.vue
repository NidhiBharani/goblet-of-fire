<script setup lang="ts">
import type { Plan } from '@goblet/api/plan';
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

function setTokenCap(plan: Plan, event: Event) {
  const input = event.target;
  if (input instanceof HTMLInputElement) {
    plan.execution.spendingCap = input.value
      ? { unit: 'tokens', amount: input.valueAsNumber }
      : null;
  }
}
</script>

<template>
  <SavedPlan
    v-if="!holds(session, 'experiment.run', projectId)"
    :project-id="projectId"
    :experiment-id="experimentId"
  />
  <ExperimentDraft v-else :project-id="projectId" :experiment-id="experimentId">
    <template #default="{ draft, parts, changedVersions, review }">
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
      <label v-if="draft.plan.execution.spendingCap?.unit !== 'usd'" class="card field">
        Spending cap in tokens
        <input
          type="number"
          min="1"
          step="1"
          :value="draft.plan.execution.spendingCap?.amount"
          @input="setTokenCap(draft.plan, $event)"
        />
      </label>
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
