<script setup lang="ts">
import type { CapabilityResult } from '@goblet/api/models';
import StateBadge from '../ui/StateBadge.vue';

/** What a test call said about a setting of a model entry. */
defineProps<{ outcome: CapabilityResult['outcome'] }>();
const states = {
  as_entry: { name: 'Confirmed', tone: 'good', sign: undefined },
  differs: { name: 'Contradicted', tone: 'bad', sign: undefined },
  untested: { name: 'Not tested', tone: 'neutral', sign: 'over' },
} as const;
</script>

<template>
  <StateBadge :tone="states[outcome].tone" :sign="states[outcome].sign">{{
    states[outcome].name
  }}</StateBadge>
</template>
