<script setup lang="ts">
import { computed } from 'vue';
import type { z } from 'zod';
import RunOutcomes from './RunOutcomes.vue';
import PlanFromRuns from './PlanFromRuns.vue';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
import VerdictBadge from '../experiments/VerdictBadge.vue';
import { showPercent, showPoints } from '../experiments/verdict-words';
import AppCard from '../ui/AppCard.vue';
import StateBadge from '../ui/StateBadge.vue';
import ChangeList from './ChangeList.vue';
import { isOver, type runsAnswer } from './runs';

/** What two runs come to: the verdict if one was planned, what differs and which tasks moved most. */
const props = defineProps<{
  pair: Extract<z.infer<typeof runsAnswer>, { a: unknown }>;
  projectId: string;
}>();
const { query } = useAwaitingDiagnosis();
const LARGEST = 4;
const moved = computed(() =>
  props.pair.taskChanges
    .filter((t) => t.change)
    .toSorted((a, b) => Math.abs(b.change) - Math.abs(a.change))
    .slice(0, LARGEST),
);
/** Why no task is said to have moved. */
const unmoved = computed(() => {
  const waiting = [props.pair.a, props.pair.b].filter(({ state }) => !isOver(state));
  if (waiting.length)
    return `Pending. ${waiting.map(({ number }) => 'Run ' + String(number)).join(' and ')} ${waiting.length === 1 ? 'has' : 'have'} not finished.`;
  return props.pair.taskChanges.length
    ? 'No movement on shared tasks'
    : 'No shared task has a pass rate in both runs';
});
const rates = computed(() => {
  const { a, b } = props.pair;
  if (!a.passRate || !b.passRate) return undefined;
  const points = showPoints(100 * (b.passRate.value - a.passRate.value));
  return `Pass rate on shared tasks: ${showPercent(a.passRate.value)} in run ${String(a.number)}, ${showPercent(b.passRate.value)} in run ${String(b.number)}, ${points} points.`;
});
</script>

<template>
  <AppCard :title="`Run ${pair.b.number} against run ${pair.a.number}`">
    <template v-if="pair.verdict !== 'inconclusive'" #aside
      ><VerdictBadge
        v-if="!pair.planned || pair.verdict"
        :verdict="pair.verdict ?? 'no_verdict'"
      /><StateBadge v-else tone="neutral" sign="waiting">Pending</StateBadge></template
    >
    <p v-if="rates">{{ rates }}</p>
    <p v-else-if="pair.leftOutTasks.length">No pass rate is available on shared tasks.</p>
    <RunOutcomes
      v-if="pair.a.reliability && pair.b.reliability"
      :reference="pair.a"
      :compared="pair.b"
    />
    <p v-if="pair.planned">
      A planned comparison. The verdict and its evidence are in the
      <RouterLink
        class="link"
        :to="{
          name: 'experiment-report',
          params: { projectId, experimentId: pair.a.experiment.id },
          query,
        }"
        >Experiment report</RouterLink
      >.
    </p>
    <template v-else>
      <p>This comparison was not planned. Only planned comparisons receive a verdict.</p>
      <PlanFromRuns
        v-if="pair.a.configVersion.contentHash !== pair.b.configVersion.contentHash"
        :project-id
        :versions="[pair.a.configVersion, pair.b.configVersion]"
      />
      <p v-else>Both runs used the same settings.</p>
    </template>
    <div class="columns even parts">
      <div class="stack">
        <h2>Config changes</h2>
        <ChangeList v-if="pair.differences.length" :changes="pair.differences" :project-id />
        <p v-else class="muted">No changes</p>
      </div>
      <div class="stack">
        <h2>Largest task changes</h2>
        <dl v-if="moved.length">
          <template v-for="t in moved" :key="t.taskId">
            <dt>{{ t.name }}</dt>
            <dd>{{ showPercent(t.before) }} → {{ showPercent(t.after) }}</dd>
            <dd>
              <b>{{ showPoints(t.change * 100) }} points</b>
            </dd>
          </template>
        </dl>
        <p v-else class="muted">{{ unmoved }}</p>
      </div>
    </div>
  </AppCard>
</template>

<style scoped>
.parts {
  padding-top: 12px;
  border-top: 1px solid var(--border);
}

dl {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  gap: 5px 14px;
  margin: 0;
}

dd {
  margin: 0;
  text-align: right;
  white-space: nowrap;
}
</style>
