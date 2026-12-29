<script setup lang="ts">
import StateBadge from '../ui/StateBadge.vue';
import { showPoints, verdictNames, verdictTones, type Verdict } from './verdict-words';

defineProps<{ verdict: Verdict; narrow?: boolean; points?: number | null | undefined }>();

const signs = {
  better: 'rise',
  worse: 'fall',
  inconclusive: undefined,
  same: undefined,
  no_verdict: undefined,
} as const satisfies Record<Verdict, string | undefined>;
</script>

<template>
  <StateBadge
    v-if="verdictNames[verdict]"
    :tone="verdictTones[verdict]"
    :sign="signs[verdict]"
    :narrow
    >{{ verdictNames[verdict] }}</StateBadge
  >
  <span v-else-if="points != null">{{ showPoints(points) }} points</span>
  <slot v-else />
</template>
