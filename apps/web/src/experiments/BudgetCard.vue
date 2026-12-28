<script setup lang="ts">
import type { ExperimentAnswer } from '@goblet/api/experiment';
import { limitsInForceSchema } from '@goblet/api/experiment-limits';
import type { SpendingCap } from '@goblet/api/plan';
import { computed } from 'vue';
import { useAnswer } from '../api/use-answer';
import AppCard from '../ui/AppCard.vue';
import CapUsage from './CapUsage.vue';
import NumberChange from './NumberChange.vue';

/** What a run has spent, with the two parts of its plan that can change after the lock. */
const props = defineProps<{
  budget: NonNullable<ExperimentAnswer['budget']>;
  concurrentTrials: number | null;
  mayControl: boolean;
  busy: boolean;
}>();
const emit = defineEmits<{ raise: [cap: SpendingCap]; concurrent: [trials: number] }>();
const { data: inForce } = useAnswer(() => '/experiment-limits', limitsInForceSchema);
const concurrentHint = computed(() => {
  const most = inForce.value?.limits.concurrentTrials;
  const maximum = most === undefined ? '' : `Maximum ${String(most)}. `;
  const workers = inForce.value?.workerLimit;
  const capacity =
    workers && most && workers < most
      ? 'Workers share ' + String(workers) + ' places across all experiments. '
      : '';
  return `${maximum}${capacity}A change applies from the next trial that starts.`;
});
function raise(amount: number) {
  if (props.budget.cap) emit('raise', { unit: props.budget.cap.unit, amount });
}
</script>
<template>
  <AppCard title="Budget">
    <CapUsage
      :cap="budget.cap"
      :cost-usd="budget.costUsd"
      :tokens="budget.tokens"
      :share="budget.shareUsed"
    />
    <template v-if="mayControl">
      <NumberChange
        v-if="budget.cap"
        :label="`New cap in ${budget.cap.unit === 'usd' ? 'dollars' : 'tokens'}`"
        hint="At the cap the run pauses, and trials already running may finish."
        :min="budget.cap.amount"
        :step="budget.cap.unit === 'usd' ? 'any' : 1"
        :busy
        @change="raise"
      />
      <NumberChange
        v-if="concurrentTrials !== null"
        label="Concurrent trials"
        :hint="concurrentHint"
        :saved="concurrentTrials"
        :min="1"
        :step="1"
        :busy
        @change="emit('concurrent', $event)"
      />
    </template>
  </AppCard>
</template>
