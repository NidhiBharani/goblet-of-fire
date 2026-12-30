<script setup lang="ts">
import type { TrialAnswer } from '@goblet/api/trial';
import { computed } from 'vue';
import AppCard from '../ui/AppCard.vue';
import AssessmentDetails from './AssessmentDetails.vue';
import ResultBadge from './ResultBadge.vue';
import { showCount } from './trace-figures';

/** Why the trial passed or failed, for someone who did not write its task. */
const props = defineProps<{ trial: TrialAnswer; combined: boolean }>();
const grading = computed(() => props.trial.grading);
const reason = computed(() => grading.value.fault ?? grading.value.reason);
/** What each attempt came to, when the result is about the attempts and not about the answer. */
const attempts = computed(() =>
  props.trial.attempts.length > 1 &&
  (props.trial.result?.startsWith('not_scored') || grading.value.fault)
    ? props.trial.attempts
    : [],
);
</script>

<template>
  <AppCard title="Grader results">
    <p v-if="!trial.result" class="muted">
      {{ trial.state === 'cancelled' ? 'Cancelled without a result.' : 'Waiting for a result.' }}
    </p>
    <p v-else-if="reason">{{ reason }}</p>

    <AssessmentDetails
      :grading="combined ? undefined : grading"
      :grade="trial.grade"
      :model="trial.realModel"
    />
    <ul v-if="attempts.length" class="rows">
      <li v-for="a in attempts" :key="a.number">
        <div class="split">
          <b>Attempt {{ showCount(a.number) }}</b>
          <ResultBadge v-if="a.ending" :result="a.ending" />
          <span v-else class="muted">No result</span>
        </div>
        <p v-if="a.reason" class="muted">{{ a.reason }}</p>
      </li>
    </ul>
  </AppCard>
</template>
