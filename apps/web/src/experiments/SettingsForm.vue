<script setup lang="ts">
import type { ConfigVersionAnswer } from '@goblet/api/config';
import { confidenceLevels, resultGroupings, type Plan } from '@goblet/api/plan';
import type { LimitsInForce, numberLimits } from '@goblet/api/experiment-limits';
import type { PlanReview } from '@goblet/api/plan-review';
import {
  groupingNames,
  resetSettings,
  sayUsd,
  withTasks,
  type SettingName,
  type SettingsBasis,
} from '@goblet/api/plan-settings';
import { whoSet } from '@goblet/api/over-limit';
import { measureNames, measureSchema, type TaskVersionSummary } from '@goblet/api/task';
import { computed } from 'vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ChoiceButtons from '../ui/ChoiceButtons.vue';
import JudgeSettings from './JudgeSettings.vue';
import SpendingCapField from './SpendingCapField.vue';
import SettingGroup from './SettingGroup.vue';
import SettingRow from './SettingRow.vue';

/** The settings of one experiment, in groups, or those a project starts each one with. */
const props = defineProps<{
  /** Set for the defaults of a project: the groups open one at a time and nothing is reset. */
  defaults?: boolean;
  configs: ConfigVersionAnswer[];
  basis: Omit<SettingsBasis, 'tasks'> & { tasks: TaskVersionSummary[] };
  limits: LimitsInForce;
  review: PlanReview;
  /** What is left of the project budget, if it has one. */
  budgetLeftUsd?: number | null | undefined;
}>();
const plan = defineModel<Plan>('plan', { required: true });

type Named<Key extends keyof Plan['inspection']> = {
  value: Plan['inspection'][Key];
  name: string;
}[];
const levels = confidenceLevels.map((value) => ({ value, name: `${String(value)}%` }));
const groupings = resultGroupings.map((value) => ({ value, name: groupingNames[value] }));

const traceDetails: Named<'traceDetail'> = [
  { value: 'full', name: 'Full' },
  { value: 'without_tool_output', name: 'Without tool output' },
];
const retainedFiles: Named<'retainedFiles'> = [
  { value: 'every_changed_file', name: 'All changed' },
  { value: 'failed_trials', name: 'Failed only' },
  { value: 'none', name: 'None' },
];
const onOrOff = [
  { value: 'off', name: 'Off' },
  { value: 'on', name: 'On' },
];

/** All tasks of the chosen agents, or those of them that measure one thing. */
const taskChoices = computed(() => {
  const covered = props.basis.tasks.filter(({ agent }) => plan.value.agentIds.includes(agent.id));
  const some = measureSchema.options
    .map((measure) => ({
      value: measure,
      name: measureNames[measure],
      tasks: covered.filter(({ tags }) => tags.measures === measure),
    }))
    .filter(({ tasks }) => tasks.length > 0 && tasks.length < covered.length);
  return [{ value: 'all' as const, name: 'All', tasks: covered }, ...some].map((choice) => ({
    ...choice,
    name: `${choice.name}, ${String(choice.tasks.length)}`,
  }));
});
const chosenTasks = computed(() => {
  const used = props.review.settings.tasksUsed.value.join();
  return taskChoices.value.find(
    ({ tasks }) => tasks.map(({ versionId }) => versionId).join() === used,
  )?.value;
});

function useTasks(value: (typeof taskChoices.value)[number]['value']): void {
  const choice = taskChoices.value.find((one) => one.value === value);
  if (choice) plan.value = withTasks(plan.value, choice.tasks);
}

/** The field shows no minimum difference as 0. */
const minimumDifference = computed({
  get: () => plan.value.analysis.minimumDifference ?? 0,
  set: (value) => {
    plan.value.analysis.minimumDifference = value === 0 ? null : value;
  },
});

/** The execution settings that are a number. */
const amounts: {
  setting: Exclude<keyof Plan['execution'], 'addresses' | 'spendingCap'>;
  unit?: string;
  /** The limit that holds it. */
  limit?: (typeof numberLimits)[number];
  min?: number;
  max?: number;
  step?: number;
}[] = [
  { setting: 'concurrentTrials', limit: 'concurrentTrials', min: 1, step: 1 },
  { setting: 'platformFaultRetries', min: 0, max: 10, step: 1 },
  { setting: 'timeLimitMinutes', unit: 'minutes', limit: 'minutesPerTrial' },
  { setting: 'processors', limit: 'processors' },
  { setting: 'memoryGb', unit: 'GB', limit: 'memoryGb' },
  { setting: 'diskGb', unit: 'GB', limit: 'diskGb' },
];

function mostOf(limit: (typeof numberLimits)[number]): string {
  const { limits, lastSet } = props.limits;
  if (
    limit === 'concurrentTrials' &&
    props.limits.workerLimit &&
    props.limits.workerLimit < limits.concurrentTrials
  )
    return (
      'Maximum ' +
      String(limits.concurrentTrials) +
      '. Workers share ' +
      String(props.limits.workerLimit) +
      ' places across all experiments.'
    );
  return `At most ${limits[limit].toLocaleString('en')}, set by ${whoSet(lastSet, limit)}`;
}

const capHint = computed(() =>
  props.budgetLeftUsd == null ? undefined : `${sayUsd(props.budgetLeftUsd)} left in project budget`,
);

/** The admin's list, and what the experiment has that is no longer on it. */
const addressChoices = computed(() =>
  [...new Set([...props.limits.limits.addresses, ...plan.value.execution.addresses])].sort(),
);

function reset(...settings: SettingName[]): void {
  plan.value = resetSettings(plan.value, props.basis, settings);
}

function resetAll(): void {
  plan.value = resetSettings(plan.value, props.basis);
}
</script>

<template>
  <div :class="defaults ? 'rows' : 'columns even'">
    <div :class="{ column: !defaults }">
      <AppCard v-if="!defaults" title="Trials and tasks">
        <div>
          <SettingRow
            setting="tasksUsed"
            :review="review"
            :bare="defaults"
            @reset="reset('tasksUsed')"
          >
            <span v-if="plan.agentIds.length === 0" class="muted">No agent chosen</span>
            <ChoiceButtons v-else :choices="taskChoices" :chosen="chosenTasks" @choose="useTasks" />
          </SettingRow>
          <SettingRow
            v-slot="{ labelledBy }"
            setting="trialsPerMainTask"
            :review="review"
            :bare="defaults"
            @reset="reset('trialsPerMainTask')"
          >
            <input
              v-model.number="plan.trialsPerTask.main"
              type="number"
              min="1"
              step="1"
              required
              :aria-labelledby="labelledBy"
            />
          </SettingRow>
          <SettingRow
            v-slot="{ labelledBy }"
            setting="trialsPerOtherTask"
            :review="review"
            :bare="defaults"
            @reset="reset('trialsPerOtherTask')"
          >
            <input
              v-model.number="plan.trialsPerTask.other"
              type="number"
              min="1"
              step="1"
              required
              :aria-labelledby="labelledBy"
            />
          </SettingRow>
        </div>
      </AppCard>
      <SettingGroup title="Analysis" :folded="defaults">
        <div>
          <JudgeSettings
            v-model="plan"
            :configs
            :project-defaults="defaults ? undefined : basis.projectDefaults?.analysis"
          />
          <SettingRow
            setting="confidenceLevel"
            :review="review"
            :bare="defaults"
            @reset="reset('confidenceLevel')"
          >
            <ChoiceButtons
              :choices="levels"
              :chosen="plan.analysis.confidenceLevel"
              @choose="plan.analysis.confidenceLevel = $event"
            />
          </SettingRow>
          <SettingRow
            v-slot="{ labelledBy }"
            setting="minimumDifference"
            unit="points"
            hint="0 counts every difference"
            :review="review"
            :bare="defaults"
            @reset="reset('minimumDifference')"
          >
            <input
              v-model.number="minimumDifference"
              type="number"
              min="0"
              max="100"
              step="any"
              required
              :aria-labelledby="labelledBy"
            />
          </SettingRow>
          <SettingRow
            v-slot="{ labelledBy }"
            setting="maximumUnscored"
            unit="%"
            hint="Above it a config gets no verdict"
            :review="review"
            :bare="defaults"
            @reset="reset('maximumUnscored')"
          >
            <input
              v-model.number="plan.analysis.maximumUnscored"
              type="number"
              min="0"
              max="100"
              step="any"
              required
              :aria-labelledby="labelledBy"
            />
          </SettingRow>
          <SettingRow setting="groupBy" :review="review" :bare="defaults" @reset="reset('groupBy')">
            <ChoiceButtons
              :choices="groupings"
              :chosen="plan.analysis.groupBy"
              @choose="plan.analysis.groupBy = $event"
            />
          </SettingRow>
        </div>
      </SettingGroup>
      <AppCard v-if="!defaults" title="Inspection">
        <div>
          <SettingRow
            setting="traceDetail"
            :review="review"
            :bare="defaults"
            @reset="reset('traceDetail')"
          >
            <ChoiceButtons
              :choices="traceDetails"
              :chosen="plan.inspection.traceDetail"
              @choose="plan.inspection.traceDetail = $event"
            />
          </SettingRow>
          <SettingRow
            setting="retainedFiles"
            :review="review"
            :bare="defaults"
            @reset="reset('retainedFiles')"
          >
            <ChoiceButtons
              :choices="retainedFiles"
              :chosen="plan.inspection.retainedFiles"
              @choose="plan.inspection.retainedFiles = $event"
            />
          </SettingRow>
          <SettingRow
            setting="suggestFailureCauses"
            hint="A person assigns the cause"
            :review="review"
            :bare="defaults"
            @reset="reset('suggestFailureCauses')"
          >
            <ChoiceButtons
              :choices="onOrOff"
              :chosen="plan.inspection.suggestFailureCauses ? 'on' : 'off'"
              @choose="plan.inspection.suggestFailureCauses = $event === 'on'"
            />
          </SettingRow>
        </div>
      </AppCard>
    </div>
    <SettingGroup title="Execution" :folded="defaults">
      <div>
        <SettingRow
          v-for="{ setting, unit, limit, min, max, step } in amounts"
          :key="setting"
          v-slot="{ labelledBy }"
          :setting="setting"
          :unit="unit"
          :hint="limit ? mostOf(limit) : '0 to 10. A failure is never retried'"
          :review="review"
          :bare="defaults"
          @reset="reset(setting)"
        >
          <input
            v-model.number="plan.execution[setting]"
            type="number"
            :min="min ?? 0"
            :max="max"
            :step="step ?? 'any'"
            required
            :aria-labelledby="labelledBy"
          />
        </SettingRow>
        <SettingRow
          setting="spendingCap"
          :hint="capHint"
          :review="review"
          :bare="defaults"
          @reset="reset('spendingCap')"
        >
          <SpendingCapField v-model="plan.execution.spendingCap" />
        </SettingRow>
        <SettingRow
          setting="addresses"
          :hint="`The list is set by ${whoSet(limits.lastSet, 'addresses')}`"
          :review="review"
          :bare="defaults"
          @reset="reset('addresses')"
        >
          <span v-if="addressChoices.length === 0" class="muted">No addresses approved</span>
          <div v-else class="addresses">
            <label v-for="address in addressChoices" :key="address">
              <input v-model="plan.execution.addresses" type="checkbox" :value="address" />
              {{ address }}
            </label>
          </div>
        </SettingRow>
      </div>
    </SettingGroup>
  </div>
  <AppNote v-if="review.limitations.length > 0" tone="warn" role="region" aria-label="Limitations">
    <b>Less strict than the default.</b> Listed as a limitation on the report.
    <ul>
      <li v-for="limitation in review.limitations" :key="limitation">{{ limitation }}</li>
    </ul>
  </AppNote>
  <div v-if="!defaults">
    <button
      class="button"
      type="button"
      :disabled="review.overrides.length === 0"
      @click="resetAll"
    >
      Reset all
    </button>
  </div>
</template>

<style scoped>
input[type='number'] {
  width: 84px;
}

.addresses {
  display: grid;
  gap: 4px;
}

.addresses label {
  display: flex;
  align-items: center;
  gap: 7px;
  overflow-wrap: anywhere;
}

ul {
  margin: 0;
  padding-left: 18px;
}
</style>
