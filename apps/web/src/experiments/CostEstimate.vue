<script setup lang="ts">
import type { Estimate } from '@goblet/api/estimate';
import type { Plan } from '@goblet/api/plan';
import { sayUsd } from '@goblet/api/plan-settings';
import { computed } from 'vue';
import CapUsage from './CapUsage.vue';

const props = defineProps<{ plan: Plan; estimate: Estimate }>();
const cap = computed(() => props.plan.execution.spendingCap);
const share = computed(() => {
  const spend = cap.value?.unit === 'tokens' ? props.estimate.tokens : props.estimate.costUsd;
  return cap.value && cap.value.amount > 0 && spend !== null ? spend / cap.value.amount : null;
});
function label(id: string) {
  return id === props.plan.baselineId
    ? 'Baseline'
    : props.plan.compared.find((one) => one.configVersionId === id)?.label || 'Compared config';
}
function duration(seconds: number) {
  const total = Math.ceil(seconds);
  return (
    [
      String(Math.floor(total / 3600)) + ' h',
      String(Math.floor((total % 3600) / 60)) + ' min',
      String(total % 60) + ' s',
    ]
      .filter((part) => !part.startsWith('0 '))
      .join(' ') || '0 s'
  );
}
</script>
<template>
  <section class="card stack" aria-labelledby="estimate">
    <h2 id="estimate">Cost estimate</h2>
    <slot />
    <template v-if="estimate.configs.length">
      <CapUsage :cap :tokens="estimate.tokens" :cost-usd="estimate.costUsd" :share />
      <p class="muted">
        Main and other tasks × trials per task, at average input and output tokens × dollars per
        million.
      </p>
      <div v-for="one in estimate.configs" :key="one.configVersionId">
        <b>{{ label(one.configVersionId) }}</b> · {{ one.source }} · {{ one.averages.seconds }} s
        per trial
        <p class="mono">
          {{ one.formula }} = {{ one.costUsd === null ? 'Unknown' : sayUsd(one.costUsd) }} ·
          {{ one.tokens.toLocaleString('en') }} tokens
        </p>
      </div>
      <p>
        <b>Total</b>
        <span class="mono"
          >{{ estimate.costFormula }} =
          {{ estimate.costUsd === null ? 'Unknown' : sayUsd(estimate.costUsd) }}</span
        >
      </p>
      <p>
        <b>Duration</b> · Trial seconds / concurrent trials
        <span class="mono">{{ estimate.timeFormula }} = {{ duration(estimate.seconds) }}</span>
      </p>
    </template>
    <p v-else class="muted">Choose configs to estimate cost and running time.</p>
  </section>
</template>
<style scoped>
.mono {
  overflow-wrap: anywhere;
}
</style>
