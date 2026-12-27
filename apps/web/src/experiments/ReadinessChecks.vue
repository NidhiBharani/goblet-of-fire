<script setup lang="ts">
import type { ReadinessItem } from '@goblet/api/plan-review';
import AppCard from '../ui/AppCard.vue';
import StateLine from '../ui/StateLine.vue';

defineProps<{ items: ReadinessItem[] }>();

const states = {
  ready: { tone: 'good' },
  // The text says by itself that something is not there.
  missing: { tone: 'bad' },
  blocked: { tone: 'bad', state: 'Blocked' },
  warning: { tone: 'warn', state: 'Warning' },
} as const;
</script>

<template>
  <AppCard title="Readiness checks">
    <ul>
      <li v-for="{ state, text } in items" :key="text">
        <StateLine v-bind="states[state]">{{ text }}</StateLine>
      </li>
    </ul>
    <slot />
  </AppCard>
</template>

<style scoped>
ul {
  display: grid;
  gap: 7px;
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
