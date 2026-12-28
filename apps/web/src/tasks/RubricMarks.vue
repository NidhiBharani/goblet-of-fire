<script setup lang="ts">
import type { RubricResult } from '@goblet/contracts';
import StateBadge from '../ui/StateBadge.vue';

/** How the judge marked one reply: each criterion with its reason and the words it rests on. */
defineProps<{
  result: RubricResult;
  model?: string | null | undefined;
  criteria?: { id: string; text: string }[];
}>();
</script>
<template>
  <div class="stack">
    <div class="page-actions">
      <StateBadge :tone="result.passed ? 'good' : 'bad'">{{
        result.passed ? 'Passed' : 'Failed'
      }}</StateBadge>
      <b>Score {{ result.score }} of 100, pass mark {{ result.pass_mark }}%</b>
    </div>
    <ol class="rows">
      <li v-for="(m, i) in result.marks" :key="m.id">
        <StateBadge :tone="m.met ? 'good' : 'bad'">{{ m.met ? 'Met' : 'Not met' }}</StateBadge>
        <div>
          <p>
            <b>{{ i + 1 }}. {{ criteria?.find((c) => c.id === m.id)?.text ?? m.id }}</b
            ><span class="muted"> Weight {{ m.weight }}{{ m.required ? ', required' : '' }}</span>
          </p>
          <p>{{ m.reason }}</p>
          <p class="muted">“{{ m.quote }}”</p>
        </div>
      </li>
    </ol>
    <p class="muted">
      The score is the weight met as a share of all weight.
      {{
        result.required_met ? 'All required criteria are met.' : 'A required criterion is not met.'
      }}
      {{ model ? `Judge ${model}.` : '' }}
    </p>
  </div>
</template>

<style scoped>
/* The marks stand in one line down the left, the words beside them. */
li {
  align-items: start;
  display: grid;
  grid-template-columns: 84px minmax(0, 1fr);
  gap: 4px 10px;
  overflow-wrap: anywhere;
}
</style>
