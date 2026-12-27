<script setup lang="ts">
import type { RubricResult } from '@goblet/contracts';
import StateBadge from '../ui/StateBadge.vue';
defineProps<{
  result: RubricResult;
  model?: string | null | undefined;
  criteria?: { id: string; text: string }[];
}>();
</script>
<template>
  <div class="stack">
    <h2>Judge · {{ model ?? 'Real model unknown' }}</h2>
    <div v-for="m in result.marks" :key="m.id" class="stack">
      <p>
        <StateBadge :tone="m.met ? 'good' : 'bad'">{{ m.met ? 'Met' : 'Not met' }}</StateBadge>
        {{ criteria?.find((c) => c.id === m.id)?.text ?? m.id }} · Weight {{ m.weight }}
        {{ m.required ? '· Required' : '' }}
      </p>
      <p>{{ m.reason }}</p>
      <p class="quoted">“{{ m.quote }}”</p>
    </div>
    <strong
      >Score {{ result.score }} of 100 · Pass mark {{ result.pass_mark }}% ·
      {{ result.passed ? 'Passed' : 'Failed' }}</strong
    >
    <p class="muted">
      Weight met divided by all weight, as a percentage.
      {{ result.required_met ? 'All required criteria met.' : 'A required criterion was missed.' }}
    </p>
  </div>
</template>
