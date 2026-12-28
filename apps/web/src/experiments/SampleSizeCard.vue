<script setup lang="ts">
import { plannedComparisons, type Plan } from '@goblet/api/plan';
import type { PlannedSize } from '@goblet/api/sample-size';
import { computed, ref, useId } from 'vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FormField from '../ui/FormField.vue';
import {
  methodWords,
  percentOf,
  pointsOf,
  questionWords,
  sufficiency,
  tasksRequired,
  trialsWords,
} from './sample-size-words';
import { useSampleSize } from './use-sample-size';

/** How many main tasks the plan takes, and the number of trials chosen with its reason. */
const props = defineProps<{
  projectId: string;
  mainTaskCount: number;
  mayChange: boolean;
}>();
const plan = defineModel<Plan>('plan', { required: true });
const form = useId();

/** What a number field holds. An empty one holds text. */
type Entered = number | '';
const chosen = computed(() => plan.value.sampleSize);
const enteredRate = (passRate: number | undefined): Entered =>
  passRate === undefined ? '' : percentOf(passRate);
const baseline = ref(enteredRate(chosen.value?.request.baseline_pass_rate));
const expected = ref(enteredRate(chosen.value?.request.expected_pass_rate));
/** The plan's own number, until the person tries another. */
const tried = ref<Entered>();
const trials = computed<Entered>({
  get: () => tried.value ?? plan.value.trialsPerTask.main,
  set: (entered) => {
    tried.value = entered;
  },
});

const tooMany = computed(() => plannedComparisons(plan.value) > 100);
const size = computed<PlannedSize | undefined>(() => {
  if (!props.mayChange || tooMany.value) return undefined;
  if (baseline.value === '' || expected.value === '' || trials.value === '') return undefined;
  return {
    baselinePassRate: baseline.value / 100,
    expectedPassRate: expected.value / 100,
    trials: trials.value,
    mainTasks: props.mainTaskCount,
    comparedConfigs: plan.value.compared.length,
    plannedComparisons: plannedComparisons(plan.value),
  };
});
const { answer, failure, askAgain } = useSampleSize(
  () => props.projectId,
  () => size.value,
);

const approximation = computed(() => {
  if (!answer.value) return [];
  const figures = answer.value.result.approximation;
  const tasks = (count: number | 'no_gap') =>
    count === 'no_gap' ? 'No gap' : count.toLocaleString('en');
  const halfWidth = pointsOf(figures.interval_half_width);
  return [
    ['Tasks required', tasks(figures.tasks_required)],
    ['With twice the trials', tasks(figures.tasks_required_with_twice_the_trials)],
    ['With half the variation', tasks(figures.tasks_required_with_half_the_variation)],
    ['Interval', figures.interval_half_width === null ? halfWidth : `± ${halfWidth}`],
    ['Detectable at this size', figures.detectable ? 'Yes' : 'No'],
    ['Largest hidden difference', pointsOf(figures.largest_hidden_difference)],
  ];
});

const reason = ref('');
function choose(): void {
  if (!answer.value || reason.value === '') return;
  plan.value.sampleSize = { ...answer.value, reason: reason.value };
  plan.value.trialsPerTask.main = answer.value.request.trials;
  tried.value = undefined;
  reason.value = '';
}

/** Whether the plan still has the size its recorded answer is about. */
const outdated = computed(() => {
  if (!chosen.value) return false;
  const { trials: chosenTrials, tasks, comparisons } = chosen.value.request;
  return (
    chosenTrials !== plan.value.trialsPerTask.main ||
    tasks !== props.mainTaskCount ||
    chosen.value.request.configs !== Math.max(plan.value.compared.length + 1, 2) ||
    comparisons !== Math.max(plannedComparisons(plan.value), plan.value.compared.length, 1)
  );
});
</script>

<template>
  <AppCard title="Sample size">
    <p v-if="tooMany" class="muted">Sample size planning supports up to 100 planned comparisons.</p>
    <template v-if="mayChange && !tooMany">
      <!-- A form of its own: an unfinished question to the planner stops no saving of the plan. -->
      <Teleport to="body"><form :id="form" @submit.prevent="choose"></form></Teleport>
      <div class="fields">
        <FormField v-slot="{ field }" label="Baseline, %">
          <input
            v-bind="field"
            v-model.number="baseline"
            :form="form"
            type="number"
            min="0"
            max="100"
            step="any"
            required
          />
        </FormField>
        <FormField v-slot="{ field }" label="Expected, %">
          <input
            v-bind="field"
            v-model.number="expected"
            :form="form"
            type="number"
            min="0"
            max="100"
            step="any"
            required
          />
        </FormField>
        <FormField v-slot="{ field }" label="Trials">
          <input
            v-bind="field"
            v-model.number="trials"
            :form="form"
            type="number"
            min="1"
            max="1000"
            step="1"
            required
          />
        </FormField>
      </div>
      <ErrorNote v-if="failure"
        >{{ failure
        }}<template #actions
          ><button class="button" type="button" @click="askAgain">Try again</button></template
        ></ErrorNote
      >
      <div v-else class="stack" aria-live="polite">
        <p v-if="!size" class="muted">
          Enter both pass rates and the trials per main task to see the tasks required.
        </p>
        <p v-else-if="!answer" class="muted">Simulating runs</p>
        <template v-else>
          <p class="required">{{ tasksRequired(answer) }}</p>
          <AppNote :tone="sufficiency(answer).tone">{{ sufficiency(answer).text }}</AppNote>
          <p class="muted">{{ methodWords(answer) }}</p>
        </template>
      </div>
      <template v-if="answer">
        <h3 :id="form + '-approximation'">Approximation</h3>
        <dl class="values" :aria-labelledby="form + '-approximation'">
          <template v-for="[name, value] in approximation" :key="name">
            <dt>{{ name }}</dt>
            <dd>{{ value }}</dd>
          </template>
        </dl>
        <FormField v-slot="{ field }" label="Reason">
          <textarea
            v-bind="field"
            v-model.trim="reason"
            :form="form"
            rows="2"
            maxlength="2000"
            required
          ></textarea>
        </FormField>
        <button class="button" type="submit" :form="form">
          Use {{ trialsWords(answer.request.trials) }}
        </button>
      </template>
    </template>
    <div v-if="chosen" class="stack" role="group" :aria-labelledby="form + '-chosen'">
      <h3 :id="form + '-chosen'">Chosen</h3>
      <dl class="values">
        <dt>Trials</dt>
        <dd>{{ trialsWords(chosen.request.trials) }}</dd>
        <dt>Reason</dt>
        <dd class="reason">{{ chosen.reason }}</dd>
        <dt>Pass rates</dt>
        <dd>{{ questionWords(chosen) }}</dd>
        <dt>Answer</dt>
        <dd>{{ tasksRequired(chosen) }}. {{ sufficiency(chosen).text }}</dd>
      </dl>
      <AppNote v-if="outdated" tone="warn">The plan has changed since.</AppNote>
    </div>
    <p v-else-if="!mayChange" class="muted">No sample size chosen.</p>
  </AppCard>
</template>

<style scoped>
.fields {
  --field-width: 80px;
}

.required {
  font-size: 15px;
  font-weight: 600;
}

.values {
  --label-width: 150px;
}

[role='group'] .values {
  --label-width: 80px;
}

[role='group'] {
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.reason {
  white-space: pre-wrap;
}
</style>
