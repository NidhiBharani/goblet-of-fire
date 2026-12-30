<script setup lang="ts">
import { priceFor, type Estimate } from '@goblet/api/estimate';
import type { Budget } from '@goblet/api/experiment-options';
import type { Plan } from '@goblet/api/plan';
import { sayUsd } from '@goblet/api/plan-settings';
import { computed } from 'vue';
import AppCard from '../ui/AppCard.vue';
import { counted } from '../ui/words';
import CapUsage from './CapUsage.vue';
import { sayDuration, sayTokens, sourceWords } from './estimate-words';

/** What a plan would spend and how long it would take, with the sums that lead there. */
const props = defineProps<{ plan: Plan; estimate: Estimate; budget?: Budget | undefined }>();
const cap = computed(() => props.plan.execution.spendingCap);
const share = computed(() => {
  const spend = cap.value?.unit === 'tokens' ? props.estimate.tokens : props.estimate.costUsd;
  return cap.value && cap.value.amount > 0 && spend !== null ? spend / cap.value.amount : null;
});
function nameOf(id: string): string {
  if (id === props.plan.baselineId) return 'Baseline';
  return props.plan.compared.find((one) => one.configVersionId === id)?.label || 'Compared config';
}
const rounded = (value: number, digits = 0) =>
  value.toLocaleString('en', { maximumFractionDigits: digits });

/** One line for each config: its trials, what one uses, and what that comes to. */
const sums = computed(() =>
  props.estimate.configs.map((one) => {
    const price = priceFor(props.plan.prices, one);
    const { inputTokens, outputTokens } = one.averages;
    const cached =
      price?.cachedInputUsdPerMillion == null ? 0 : (one.averages.cachedInputTokens ?? 0);
    const discount =
      cached && price?.cachedInputUsdPerMillion != null
        ? ` + ${rounded(cached)} cached × ${sayUsd(price.cachedInputUsdPerMillion)}`
        : '';
    const use =
      price && one.costUsd !== null
        ? `(${rounded(inputTokens - cached)} input tokens × ${sayUsd(price.inputUsdPerMillion)}${discount} + ${rounded(outputTokens)} output tokens × ${sayUsd(price.outputUsdPerMillion)}) per million = ${sayUsd(one.costUsd)}`
        : `${sayTokens(inputTokens + outputTokens)} = ${sayTokens(one.tokens)}`;
    return {
      id: one.configVersionId,
      name: nameOf(one.configVersionId),
      text: `${counted(one.trials, 'trial')} × ${use}`,
      source: sourceWords[one.source],
    };
  }),
);
const time = computed(() => {
  const each = props.estimate.configs
    .map(({ trials, averages }) => `${rounded(trials)} × ${rounded(averages.seconds, 1)} s`)
    .join(' + ');
  const atOnce = counted(
    props.estimate.effectiveConcurrency ?? props.plan.execution.concurrentTrials,
    'concurrent trial',
  );
  return `(${each}) ÷ ${atOnce} = ${sayDuration(props.estimate.seconds)}`;
});
</script>
<template>
  <AppCard title="Cost estimate">
    <p v-if="!estimate.configs.length" class="muted">
      Choose configs to estimate cost and running time.
    </p>
    <template v-else>
      <CapUsage :cap :tokens="estimate.tokens" :cost-usd="estimate.costUsd" :share
        ><span>Duration {{ sayDuration(estimate.seconds) }}</span></CapUsage
      >
      <p v-if="budget?.leftUsd != null" class="muted">
        {{ sayUsd(budget.leftUsd) }} left in project budget{{
          budget.unknownPriceCalls
            ? `, without ${counted(budget.unknownPriceCalls, 'call')} of unknown price`
            : ''
        }}
      </p>
      <dl class="values">
        <template v-for="{ id, name, text, source } in sums" :key="id">
          <dt>{{ name }}</dt>
          <dd>
            {{ text }}
            <p class="muted">{{ source }}</p>
          </dd>
        </template>
        <template v-if="estimate.judge">
          <dt>Judge</dt>
          <dd>
            {{ counted(estimate.judge.calls, 'rubric reply') }} × (1,000 input + 500 output tokens)
            =
            {{ estimate.judge.costUsd === null ? 'Price unknown' : sayUsd(estimate.judge.costUsd) }}
          </dd>
        </template>
        <dt>Duration</dt>
        <dd>
          {{ time }}
          <p v-if="estimate.effectiveConcurrency" class="muted">
            Workers can run at most {{ estimate.effectiveConcurrency }} trials at once across all
            experiments.
          </p>
        </dd>
      </dl>
    </template>
    <slot />
  </AppCard>
</template>
<style scoped>
.values {
  --label-width: 80px;
}

dt {
  overflow-wrap: anywhere;
}
</style>
