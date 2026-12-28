<script setup lang="ts">
import type { SpendingCap } from '@goblet/api/plan';
import { sayUsd } from '@goblet/api/plan-settings';
import { computed } from 'vue';
import ShareBar from '../ui/charts/ShareBar.vue';
import { sayTokens } from './estimate-words';

/** What is spent or expected, against the cap. The unit of the cap comes first. */
const props = defineProps<{
  cap: SpendingCap | null;
  costUsd: number | null;
  tokens: number | null;
  share: number | null;
}>();
/** As in "$15.00 cap" and "2,000,000 token cap". */
const capWords = computed(() => {
  if (!props.cap) return '';
  const { unit, amount } = props.cap;
  return unit === 'usd' ? `${sayUsd(amount)} cap` : `${amount.toLocaleString('en')} token cap`;
});
const figures = computed(() => {
  const cost = props.costUsd === null ? 'Cost unknown' : sayUsd(props.costUsd);
  const tokens = props.tokens === null ? 'Tokens unknown' : sayTokens(props.tokens);
  return props.cap?.unit === 'tokens'
    ? { first: tokens, other: cost }
    : { first: cost, other: tokens };
});
</script>

<template>
  <div class="usage">
    <div class="split first">
      <span
        ><b>{{ figures.first }}</b
        ><span class="muted">{{ cap ? ` of ${capWords}` : ' · No spending cap' }}</span></span
      >
      <span v-if="cap" class="muted">{{
        share === null
          ? 'Share unknown'
          : share.toLocaleString('en', { style: 'percent', maximumFractionDigits: 1 })
      }}</span>
    </div>
    <ShareBar
      v-if="cap && share !== null"
      :share="Math.min(1, share)"
      thin
      :colour="share >= 1 ? 'var(--bad-solid)' : undefined"
    />
    <div class="split muted">
      <span>{{ figures.other }}</span>
      <!-- What stands opposite the second figure, such as the duration. -->
      <slot />
    </div>
  </div>
</template>

<style scoped>
.usage {
  display: grid;
  gap: 6px;
}

.split {
  align-items: baseline;
  gap: 2px 12px;
}

/* The share stands opposite the amount, however long that is. */
.first {
  flex-wrap: nowrap;
}

.first > :last-child:not(:first-child) {
  flex: none;
}

b {
  font-size: 15px;
  line-height: 1.35;
}
</style>
