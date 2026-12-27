<script setup lang="ts">
import JudgeSettings from './JudgeSettings.vue';
import { confidenceLevels, resultGroupings, type Plan } from '@goblet/api/plan';
import type { LimitsInForce, numberLimits } from '@goblet/api/experiment-limits';
import type { PlanReview } from '@goblet/api/plan-review';
import {
  groupingNames,
  resetSettings,
  withTasks,
  type SettingName,
  type SettingsBasis,
} from '@goblet/api/plan-settings';
import { whoSet } from '@goblet/api/over-limit';
import { measureNames, measureSchema, type TaskVersionSummary } from '@goblet/api/task';
import { computed } from 'vue';
import StateBadge from '../ui/StateBadge.vue';
import ChoiceButtons from '../ui/ChoiceButtons.vue';
import SpendingCapField from './SpendingCapField.vue';
import SettingRow from './SettingRow.vue';

/** The settings of one experiment, in groups. */
const props = defineProps<{
  defaults?: boolean;
  configs: import('@goblet/api/config').ConfigVersionAnswer[];
  basis: Omit<SettingsBasis, 'tasks'> & { tasks: TaskVersionSummary[] };
  limits: LimitsInForce;
  review: PlanReview;
}>();
const plan = defineModel<Plan>('plan', { required: true });

const levels = confidenceLevels.map((value) => ({ value, name: `${String(value)}%` }));
const groupings = resultGroupings.map((value) => ({ value, name: groupingNames[value] }));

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
  return `At most ${limits[limit].toLocaleString('en')}, set by ${whoSet(lastSet, limit)}`;
}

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
  <div v-if="!defaults" class="bar">
    <p class="muted">These settings apply to this experiment only.</p>
    <button
      class="button"
      type="button"
      :disabled="review.overrides.length === 0"
      @click="resetAll"
    >
      Reset all
    </button>
  </div>
  <dl v-if="!defaults" class="card figures">
    <div>
      <dt>Trials</dt>
      <dd>{{ review.trialCount.toLocaleString('en') }}</dd>
    </div>
    <div>
      <dt>Overrides</dt>
      <dd>{{ review.overrides.length }}</dd>
    </div>
  </dl>
  <div :class="defaults ? 'stack' : 'groups'">
    <section class="card" aria-labelledby="trials-and-tasks">
      <h2 id="trials-and-tasks">Trials and tasks</h2>
      <SettingRow v-if="!defaults" setting="tasksUsed" :review="review" @reset="reset('tasksUsed')">
        <span v-if="plan.agentIds.length === 0" class="muted">No agent chosen</span>
        <ChoiceButtons v-else :choices="taskChoices" :chosen="chosenTasks" @choose="useTasks" />
      </SettingRow>
      <SettingRow
        v-slot="{ labelledBy }"
        setting="trialsPerMainTask"
        :review="review"
        @reset="reset('trialsPerMainTask')"
      >
        <input
          v-model.number="plan.trialsPerTask.main"
          class="input"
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
        @reset="reset('trialsPerOtherTask')"
      >
        <input
          v-model.number="plan.trialsPerTask.other"
          class="input"
          type="number"
          min="1"
          step="1"
          required
          :aria-labelledby="labelledBy"
        />
      </SettingRow>
    </section>
    <section v-if="!defaults" class="card" aria-labelledby="inspection">
      <h2 id="inspection">Inspection</h2>
      <SettingRow
        setting="traceDetail"
        :review="review"
        @reset="reset('traceDetail')"
        v-slot="{ labelledBy }"
      >
        <select :aria-labelledby="labelledBy" v-model="plan.inspection.traceDetail">
          <option value="full">Full</option>
          <option value="without_tool_output">Without tool output</option>
        </select>
      </SettingRow>
      <SettingRow
        setting="retainedFiles"
        :review="review"
        @reset="reset('retainedFiles')"
        v-slot="{ labelledBy }"
      >
        <select :aria-labelledby="labelledBy" v-model="plan.inspection.retainedFiles">
          <option value="every_changed_file">Every changed file</option>
          <option value="failed_trials">Failed trials only</option>
          <option value="none">None</option>
        </select>
      </SettingRow>
      <SettingRow
        setting="suggestFailureCauses"
        :review="review"
        @reset="reset('suggestFailureCauses')"
        v-slot="{ labelledBy }"
      >
        <select :aria-labelledby="labelledBy" v-model="plan.inspection.suggestFailureCauses">
          <option :value="false">Off</option>
          <option :value="true">On</option>
        </select>
      </SettingRow>
    </section>
    <section class="card" aria-labelledby="execution">
      <h2 id="execution">Execution</h2>
      <SettingRow
        v-for="{ setting, unit, limit, min, max, step } in amounts"
        :key="setting"
        v-slot="{ labelledBy }"
        :setting="setting"
        :unit="unit"
        :hint="limit ? mostOf(limit) : '0 to 10. A failure is never retried'"
        :review="review"
        @reset="reset(setting)"
      >
        <input
          v-model.number="plan.execution[setting]"
          class="input"
          type="number"
          :min="min ?? 0"
          :max="max"
          :step="step ?? 'any'"
          required
          :aria-labelledby="labelledBy"
        />
      </SettingRow>
      <SettingRow setting="spendingCap" :review="review" @reset="reset('spendingCap')">
        <SpendingCapField v-model="plan.execution.spendingCap" />
      </SettingRow>
      <SettingRow
        setting="addresses"
        :hint="`The list is set by ${whoSet(limits.lastSet, 'addresses')}`"
        :review="review"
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
    </section>
    <section class="card" aria-labelledby="analysis">
      <h2 id="analysis">Analysis</h2>
      <JudgeSettings v-model="plan" :configs />
      <button
        v-if="
          !defaults &&
          basis.projectDefaults &&
          (plan.analysis.judgeModelEntryId !== basis.projectDefaults.analysis.judgeModelEntryId ||
            plan.analysis.rubricPassMark !== basis.projectDefaults.analysis.rubricPassMark)
        "
        class="link"
        type="button"
        @click="
          plan.analysis.judgeModelEntryId = basis.projectDefaults.analysis.judgeModelEntryId;
          plan.analysis.rubricPassMark = basis.projectDefaults.analysis.rubricPassMark;
        "
      >
        Changed · Reset judge and pass mark
      </button>
      <SettingRow setting="confidenceLevel" :review="review" @reset="reset('confidenceLevel')">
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
        @reset="reset('minimumDifference')"
      >
        <input
          v-model.number="minimumDifference"
          class="input"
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
        @reset="reset('maximumUnscored')"
      >
        <input
          v-model.number="plan.analysis.maximumUnscored"
          class="input"
          type="number"
          min="0"
          max="100"
          step="any"
          required
          :aria-labelledby="labelledBy"
        />
      </SettingRow>
      <SettingRow setting="groupBy" :review="review" @reset="reset('groupBy')">
        <ChoiceButtons
          :choices="groupings"
          :chosen="plan.analysis.groupBy"
          @choose="plan.analysis.groupBy = $event"
        />
      </SettingRow>
    </section>
  </div>
  <section v-if="review.limitations.length > 0" class="card stack" aria-labelledby="limitations">
    <h2 id="limitations">Limitations</h2>
    <ul>
      <li v-for="limitation in review.limitations" :key="limitation">
        <StateBadge tone="warn">Less strict</StateBadge>
        {{ limitation }}
      </li>
    </ul>
  </section>
</template>

<style scoped>
.bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 20px;
}

.figures {
  display: flex;
  margin: 0;
  padding: 0;
}

.figures > div {
  flex: 1;
  padding: 11px 14px 12px;
}

.figures > div + div {
  border-left: 1px solid var(--border);
}

dt {
  color: var(--muted);
}

dd {
  margin: 2px 0 0;
  font-size: 22px;
  font-weight: 600;
  line-height: 1.25;
}

.groups {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
  gap: 14px;
}

.input {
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
  display: grid;
  gap: 7px;
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  display: grid;
  grid-template-columns: 100px minmax(0, 1fr);
  align-items: start;
  justify-items: start;
  gap: 10px;
}

@media (max-width: 1100px) {
  .groups {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
