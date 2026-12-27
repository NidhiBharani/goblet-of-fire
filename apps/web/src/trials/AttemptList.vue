<script setup lang="ts">
import type { TrialAnswer } from '@goblet/api/trial';
import StateBadge from '../ui/StateBadge.vue';
import { trialResults, trialStates } from './trial-results';

/** The attempts of a trial that was tried again, to choose whose timeline is shown. */
defineProps<{ attempts: TrialAnswer['attempts'] }>();
const shown = defineModel<number>('shown', { required: true });
</script>

<template>
  <section class="card stack" aria-labelledby="attempts">
    <h2 id="attempts">Attempts</h2>
    <ol>
      <li v-for="{ number, state, ending, reason } in attempts" :key="number">
        <button
          class="button"
          type="button"
          :aria-pressed="number === shown"
          @click="shown = number"
        >
          Attempt {{ number }}
        </button>
        <StateBadge v-if="ending !== null" :tone="trialResults[ending].tone">{{
          trialResults[ending].label
        }}</StateBadge>
        <StateBadge v-else :tone="trialStates[state].tone">{{
          trialStates[state].label
        }}</StateBadge>
        <span v-if="reason !== null" class="muted">{{ reason }}</span>
      </li>
    </ol>
    <p class="muted">Only the last attempt decides the result.</p>
  </section>
</template>

<style scoped>
ol {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
}

.button[aria-pressed='true'] {
  font-weight: 600;
  background: var(--accent-bg);
  border-color: var(--accent);
}
</style>
