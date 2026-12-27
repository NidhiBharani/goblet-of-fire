<script setup lang="ts">
import StateBadge from '../ui/StateBadge.vue';
import { verdictNames, type Verdict } from './verdict-words';

defineProps<{ verdict: Verdict }>();

const tones = {
  better: 'good',
  worse: 'bad',
  inconclusive: 'warn',
  same: 'neutral',
  no_verdict: 'neutral',
} as const;
</script>

<template>
  <StateBadge :tone="tones[verdict]">{{ verdictNames[verdict] }}</StateBadge>
</template>
