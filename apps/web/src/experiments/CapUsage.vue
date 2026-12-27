<script setup lang="ts">
import type { SpendingCap } from '@goblet/api/plan';
import { sayCap, sayUsd } from '@goblet/api/plan-settings';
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
    <div class="split">
      <span
        ><b>{{ figures.first }}</b
        ><span class="muted">{{
          cap ? ` of ${sayCap(cap)} cap` : ' · No spending cap'
        }}</span></span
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

b {
  font-size: 15px;
  line-height: 1.35;
}
</style>
