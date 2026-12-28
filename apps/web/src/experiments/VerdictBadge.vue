<script setup lang="ts">
import StateBadge from '../ui/StateBadge.vue';
import { verdictNames, verdictTones, type Verdict } from './verdict-words';

defineProps<{ verdict: Verdict; narrow?: boolean }>();

const signs = {
  better: 'rise',
  worse: 'fall',
  inconclusive: 'unsure',
  same: undefined,
  no_verdict: undefined,
} as const satisfies Record<Verdict, string | undefined>;
</script>

<template>
  <StateBadge :tone="verdictTones[verdict]" :sign="signs[verdict]" :narrow>{{
    verdictNames[verdict]
  }}</StateBadge>
</template>
