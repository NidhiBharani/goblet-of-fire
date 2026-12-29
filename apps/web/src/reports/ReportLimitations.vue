<script setup lang="ts">
import { counted } from '../ui/words';
import TableDetails from '../ui/TableDetails.vue';
import { RouterLink } from 'vue-router';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
import VerdictBadge from '../experiments/VerdictBadge.vue';
import AppCard from '../ui/AppCard.vue';
import StateLine from '../ui/StateLine.vue';
import EvidenceLink from './EvidenceLink.vue';
import { sayLimitation, type Report } from './report';

/** How far the results can be trusted: what limits them first, then what was checked and found in order. */
defineProps<{ report: Report; projectId: string }>();
const { query } = useAwaitingDiagnosis();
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
    <template v-if="report.earlierExperiments.length">
      <h3>Earlier experiments on this question</h3>
      <ul class="stack">
        <li v-for="e in report.earlierExperiments" :key="e.id">
          <RouterLink
            class="name"
            :to="{
              name: 'experiment-results',
              params: { projectId, experimentId: e.id },
              query,
            }"
            >{{ e.name }}</RouterLink
          >
          <TableDetails
            :fold="e.verdicts.length > 1"
            :summary="counted(e.verdicts.length, 'comparison')"
            ><p
              v-for="v in e.verdicts"
              :key="v.referenceId + '/' + v.configVersionId"
              class="verdict"
            >
              <span class="muted">{{ v.label }}</span>
              <VerdictBadge :verdict="v.verdict" :points="v.points" /></p
          ></TableDetails>
          <p v-if="!e.verdicts.length" class="muted">No verdict recorded</p>
        </li>
      </ul>
    </template>
  </AppCard>
</template>

<style scoped>
ul {
  gap: 7px;
  margin: 0;
  padding: 0;
  list-style: none;
}

h3 {
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.verdict {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  margin-top: 4px;
}
</style>
