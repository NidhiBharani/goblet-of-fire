<script setup lang="ts">
import type { SpendingCap } from '@goblet/api/plan';
import { sayCap, sayUsd } from '@goblet/api/plan-settings';
import { computed } from 'vue';
import ShareBar from '../ui/charts/ShareBar.vue';

/** What was or would be spent, led by the unit of the cap, and how much of the cap that is. */
const props = defineProps<{
  cap: SpendingCap | null;
  costUsd: number | null;
  tokens: number | null;
  share: number | null;
}>();
const spent = computed(() => {
  const cost = props.costUsd === null ? 'Cost unknown' : sayUsd(props.costUsd);
  const tokens =
    props.tokens === null
      ? 'Tokens unknown'
      : `${Math.round(props.tokens).toLocaleString('en')} tokens`;
  return props.cap?.unit === 'tokens'
    ? { first: tokens, then: cost }
    : { first: cost, then: tokens };
});
</script>
<template>
  <div class="stack">
    <div class="usage">
      <span
        ><b>{{ spent.first }}</b>
        <span class="muted">{{ cap ? ` of ${sayCap(cap)} cap` : ' · No spending cap' }}</span></span
      >
      <span v-if="cap">{{
        share === null
          ? 'Share unknown'
          : share.toLocaleString('en', { style: 'percent', maximumFractionDigits: 1 })
      }}</span>
    </div>
    <ShareBar
      v-if="cap && share !== null"
      thin
      :share
      :colour="share >= 1 ? 'var(--bad-solid)' : undefined"
    />
    <p class="muted">{{ spent.then }}</p>
  </div>
</template>
<style scoped>
.stack {
  gap: 6px;
}

.usage {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 2px 8px;
}

b {
  font-size: 15px;
}
</style>
