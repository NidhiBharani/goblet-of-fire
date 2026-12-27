<script setup lang="ts">
import type { SpendingCap } from '@goblet/api/plan';
import { sayCap, sayUsd } from '@goblet/api/plan-settings';
defineProps<{
  cap: SpendingCap | null;
  costUsd: number | null;
  tokens: number | null;
  share: number | null;
}>();
</script>
<template>
  <div class="usage">
    <div>
      <b
        >{{ costUsd === null ? 'Cost unknown' : sayUsd(costUsd) }} ·
        {{ tokens === null ? 'Tokens unknown' : tokens.toLocaleString('en') + ' tokens' }}</b
      >
      <span v-if="cap"> of {{ sayCap(cap) }} cap</span>
      <span v-else class="muted"> · No spending cap</span>
    </div>
    <b v-if="cap">{{
      share === null
        ? 'Share unknown'
        : share.toLocaleString('en', { style: 'percent', maximumFractionDigits: 2 })
    }}</b>
  </div>
  <div v-if="cap && share !== null" class="track" aria-hidden="true">
    <div :style="{ width: Math.min(100, share * 100) + '%' }"></div>
  </div>
</template>
<style scoped>
.usage {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.track,
.track div {
  height: 8px;
  border-radius: 3px;
  background: var(--track);
}
.track div {
  background: var(--accent);
}
</style>
