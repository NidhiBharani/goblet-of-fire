<script setup lang="ts">
import { attemptReason } from '../ui/words';
import type { TrialAnswer } from '@goblet/api/trial';
import AppCard from '../ui/AppCard.vue';
import ResultBadge from './ResultBadge.vue';

/** The attempts of a trial that was tried again, to choose whose timeline is shown. */
defineProps<{ attempts: TrialAnswer['attempts'] }>();
const shown = defineModel<number>('shown', { required: true });
</script>

<template>
  <AppCard title="Attempts">
    <template #aside>Only the last attempt decides the result.</template>
    <ol class="rows">
      <li v-for="{ number, state, ending, reason } in attempts" :key="number">
        <button
          class="button"
          type="button"
          :aria-pressed="number === shown"
          @click="shown = number"
        >
          Attempt {{ number }}
        </button>
        <ResultBadge :result="ending" :state="state" />
        <span v-if="reason !== null" class="muted">{{ attemptReason(reason) }}</span>
      </li>
    </ol>
  </AppCard>
</template>

<style scoped>
li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
}

.button[aria-pressed='true'] {
  background: var(--accent-bg);
  border-color: var(--accent);
}
</style>
