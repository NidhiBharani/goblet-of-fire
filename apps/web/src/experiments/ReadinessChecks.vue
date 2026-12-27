<script setup lang="ts">
import type { ReadinessItem } from '@goblet/api/plan-review';
import StateBadge from '../ui/StateBadge.vue';

defineProps<{ items: ReadinessItem[] }>();

const states = {
  ready: { tone: 'good', name: 'Ready' },
  missing: { tone: 'bad', name: 'Missing' },
  blocked: { tone: 'bad', name: 'Blocked' },
  warning: { tone: 'warn', name: 'Warning' },
} as const;
</script>

<template>
  <section class="card stack" aria-labelledby="readiness">
    <h2 id="readiness">Readiness checks</h2>
    <ul>
      <li v-for="{ state, text } in items" :key="text">
        <StateBadge :tone="states[state].tone">{{ states[state].name }}</StateBadge>
        {{ text }}
      </li>
    </ul>
  </section>
</template>

<style scoped>
ul {
  display: grid;
  gap: 7px;
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  display: grid;
  grid-template-columns: 92px minmax(0, 1fr);
  justify-items: start;
  gap: 10px;
}
</style>
