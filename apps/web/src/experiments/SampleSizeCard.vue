<script setup lang="ts">
import type { Plan } from '@goblet/api/plan';
import type { PlannedSize } from '@goblet/api/sample-size';
import { computed, ref } from 'vue';
import ErrorNote from '../access/ErrorNote.vue';
import StateBadge from '../StateBadge.vue';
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
  /** The plan is being saved, so nothing changes. */
  busy: boolean;
}>();
const plan = defineModel<Plan>('plan', { required: true });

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

const size = computed<PlannedSize | undefined>(() => {
  if (!props.mayChange) return undefined;
  if (baseline.value === '' || expected.value === '' || trials.value === '') return undefined;
  return {
    baselinePassRate: baseline.value / 100,
    expectedPassRate: expected.value / 100,
    trials: trials.value,
    mainTasks: props.mainTaskCount,
    comparedConfigs: plan.value.compared.length,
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
    comparisons !== Math.max(plan.value.compared.length, 1)
  );
});
</script>

<template>
  <section class="card stack" aria-labelledby="sample-size">
    <h2 id="sample-size">Sample size</h2>
    <form v-if="mayChange" @submit.prevent="choose">
      <fieldset class="stack" :disabled="busy">
        <div class="numbers">
          <div class="field">
            <label for="baseline-rate">Baseline, %</label>
            <input
              id="baseline-rate"
              v-model.number="baseline"
              type="number"
              min="0"
              max="100"
              step="any"
              required
            />
          </div>
          <div class="field">
            <label for="expected-rate">Expected, %</label>
            <input
              id="expected-rate"
              v-model.number="expected"
              type="number"
              min="0"
              max="100"
              step="any"
              required
            />
          </div>
          <div class="field">
            <label for="tried-trials">Trials</label>
            <input
              id="tried-trials"
              v-model.number="trials"
              type="number"
              min="1"
              max="1000"
              step="1"
              required
            />
          </div>
        </div>
        <template v-if="failure">
          <ErrorNote>{{ failure }}</ErrorNote>
          <button class="button" type="button" @click="askAgain">Try again</button>
        </template>
        <div v-else class="stack" aria-live="polite">
          <p v-if="!size" class="muted">
            Enter both pass rates and the trials per main task to see the tasks required.
          </p>
          <p v-else-if="!answer" class="muted">Simulating runs</p>
          <template v-else>
            <p class="required">{{ tasksRequired(answer) }}</p>
            <p>
              <StateBadge :tone="sufficiency(answer).tone">{{
                sufficiency(answer).text
              }}</StateBadge>
            </p>
            <p class="muted">{{ methodWords(answer) }}</p>
          </template>
        </div>
        <template v-if="answer">
          <div>
            <h3 id="approximation">Approximation</h3>
            <dl class="values" aria-labelledby="approximation">
              <template v-for="[name, value] in approximation" :key="name">
                <dt>{{ name }}</dt>
                <dd>{{ value }}</dd>
              </template>
            </dl>
          </div>
          <div class="field">
            <label for="size-reason">Reason</label>
            <textarea
              id="size-reason"
              v-model.trim="reason"
              rows="2"
              maxlength="2000"
              required
            ></textarea>
          </div>
          <button class="button" type="submit">Use {{ trialsWords(answer.request.trials) }}</button>
        </template>
      </fieldset>
    </form>
    <div v-if="chosen" class="stack" role="group" aria-labelledby="chosen-size">
      <h3 id="chosen-size">Chosen</h3>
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
      <p v-if="outdated">
        <StateBadge tone="warn">The plan has changed since</StateBadge>
      </p>
    </div>
    <p v-else-if="!mayChange" class="muted">No sample size chosen.</p>
  </section>
</template>

<style scoped>
fieldset {
  margin: 0;
  padding: 0;
  border: 0;
}

.numbers {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
}

.numbers .field {
  width: 110px;
}

.required {
  font-size: 15px;
  font-weight: 600;
}

h3 {
  margin: 0 0 6px;
  font-size: 13px;
  font-weight: 600;
}

.stack > h3 {
  margin: 0;
}

.values {
  grid-template-columns: 170px minmax(0, 1fr);
}

/* The state is a sentence here, which a narrow screen has to break. */
.badge {
  white-space: normal;
}

.reason {
  white-space: pre-wrap;
}

.field textarea {
  max-width: 640px;
}
</style>
