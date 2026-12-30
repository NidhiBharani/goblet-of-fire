<script setup lang="ts">
import AppCard from '../ui/AppCard.vue';
import StateLine from '../ui/StateLine.vue';
import EvidenceLink from './EvidenceLink.vue';
import { sayLimitation, type Report } from './report';

/** How far the results can be trusted: what limits them first, then what was checked and found in order. */
defineProps<{ report: Report }>();
/** The trials a limitation is about, for those that are about some. */
const trials: Partial<Record<Report['limitations'][number]['code'], Record<string, string>>> = {
  few_tasks: { main: 'true' },
  trials_not_scored: { 'counts-as': 'not-scored' },
};
</script>

<template>
  <AppCard title="Confidence and limitations">
    <ul class="stack">
      <li v-for="l in report.limitations.toSorted((a, b) => +b.limits - +a.limits)" :key="l.code">
        <StateLine :tone="l.limits ? 'warn' : 'good'" :state="l.limits ? 'Limitation' : undefined">
          <EvidenceLink v-if="trials[l.code] && l.count" :filters="trials[l.code]">{{
            sayLimitation(l)
          }}</EvidenceLink>
          <template v-else>{{ sayLimitation(l) }}</template>
        </StateLine>
      </li>
    </ul>
  </AppCard>
</template>

<style scoped>
ul {
  gap: 7px;
}
</style>
