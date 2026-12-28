<script setup lang="ts">
import type { ConfigVersionAnswer } from '@goblet/api/config';
import { priceFor, type Estimate } from '@goblet/api/estimate';
import type { Budget } from '@goblet/api/experiment-options';
import type { Plan } from '@goblet/api/plan';
import type { ReadinessItem } from '@goblet/api/plan-review';
import { ref } from 'vue';
import ComparisonMatrix from './ComparisonMatrix.vue';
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
import PlannedComparisons from './PlannedComparisons.vue';
import AppCard from '../ui/AppCard.vue';
import FormField from '../ui/FormField.vue';

const building = ref(false);
const session = useSession();
defineProps<{ projectId: string; experimentId: string }>();

/** A cap in tokens cannot be held against a budget in dollars. */
function checkBudget({ execution }: Plan, budget: Budget | undefined): ReadinessItem[] {
  const { spendingCap: cap } = execution;
  if (budget?.leftUsd == null || cap?.unit !== 'usd') return [];
  return cap.amount > budget.leftUsd
    ? [{ state: 'blocked', text: 'Cap above what is left of the project budget' }]
    : [{ state: 'ready', text: 'Cap within project budget' }];
}

function pricedModels(
  estimate: Estimate,
  versions: ConfigVersionAnswer[],
  models: { id: string; name: string }[],
) {
  const rates = new Map<string, { name: string; modelEntryId: string }>();
  for (const { modelEntryId, modelEntryVersionId, configVersionId } of estimate.configs) {
    const id = modelEntryVersionId ?? modelEntryId;
    if (rates.has(id)) continue;
    const version = versions.find((v) => v.versionId === configVersionId);
    const name = version?.model ?? models.find((m) => m.id === modelEntryId)?.name ?? 'Model';
    const label = version?.modelEntryNumber
      ? name + ' · catalog v' + String(version.modelEntryNumber)
      : name;
    rates.set(id, { name: label, modelEntryId });
  }
  const judge = estimate.judge?.modelEntryId;
  if (judge && !rates.has(judge)) {
    const model = models.find((m) => m.id === judge);
    rates.set(judge, { name: model ? 'Judge · ' + model.name : 'Judge', modelEntryId: judge });
  }
  return rates;
}
</script>

<template>
  <SavedPlan
    v-if="!holds(session, 'experiment.run', projectId) || !holds(session, 'config.view', projectId)"
    :project-id="projectId"
    :experiment-id="experimentId"
  />
  <ExperimentDraft
    v-else
    :project-id="projectId"
    :experiment-id="experimentId"
    note="The plan locks when the run starts."
  >
    <template
      #default="{
        draft,
        parts,
        changedVersions,
        review,
        estimate,
        mayChange,
        changed,
        savedChecksHold,
        refreshMatrix,
        attempt,
        budget,
      }"
      ><PresetCard
        v-if="mayChange"
        v-model:plan="draft.plan"
        :review="review"
        :refresh="refreshMatrix"
        :attempt
        :builds="parts.harnessBuilds"
        :project-id
        :experiment-id
      />
      <div class="columns">
        <div class="column">
          <PlanConfigs
            v-model:plan="draft.plan"
            :project-id
            :versions="changedVersions"
            :comparisons="review.comparisons"
          >
            <template v-if="mayChange">
              <span v-if="changed" class="muted">Save the draft before choosing combinations.</span>
              <button class="button" type="button" :disabled="changed" @click="building = true">
                Choose combinations
              </button>
            </template>
          </PlanConfigs>
          <PlannedComparisons :plan="draft.plan" :review="review" />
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
            :choices="parts.taskSetChoices"
            :tasks="parts.tasks"
            :review="review"
          />
          <ReadinessChecks :items="[...review.readiness, ...checkBudget(draft.plan, budget)]">
            <p v-if="mayChange && !savedChecksHold" class="muted">
              Save the draft to check its task reviews and its judge.
            </p>
          </ReadinessChecks>
        </div>
        <div class="column">
          <SampleSizeCard
            :key="experimentId"
            v-model:plan="draft.plan"
            :project-id="projectId"
            :main-task-count="review.mainTaskCount"
            :may-change="mayChange"
          />
          <CostEstimate v-if="estimate" :plan="draft.plan" :estimate :budget>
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
                v-for="[id, { name, modelEntryId }] in pricedModels(
                  estimate,
                  changedVersions,
                  parts.modelEntries,
                )"
                :id
                :key="experimentId + id"
                :price="
                  priceFor(draft.plan.prices, {
                    modelEntryId,
                    modelEntryVersionId: id === modelEntryId ? null : id,
                  })
                "
                v-model="draft.plan.prices"
                :name
              />
              <p class="muted">Without both prices of a model, only a cap in tokens holds.</p>
            </template>
          </CostEstimate>
          <AppCard v-else-if="mayChange" title="Cost estimate">
            Restore or replace unavailable configs to see the full estimate.
          </AppCard>
          <OverridesCard :overrides="review.overrides" />
        </div>
      </div>
    </template>
    <template #after="{ draft, mayChange, refreshMatrix }">
      <ComparisonMatrix
        v-if="building && mayChange"
        :project-id
        :experiment-id
        :plan="draft.plan"
        :refresh="refreshMatrix"
        @close="building = false"
      />
    </template>
  </ExperimentDraft>
</template>
