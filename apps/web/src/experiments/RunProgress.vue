<script setup lang="ts">
import type { ExperimentTrial } from '@goblet/api/experiment';
import type { ExperimentProgress } from '@goblet/api/experiment-options';
import type { Plan } from '@goblet/api/plan';
import { computed } from 'vue';
import AppCard from '../ui/AppCard.vue';
import ConfigName from '../ui/ConfigName.vue';
import CountCells from '../ui/charts/CountCells.vue';
import { configColour } from '../ui/config-colour';
import { labelPlan } from './plan-labels';

/** How many trials of each task ended, for each config. It never says how many passed. */
const props = defineProps<{
  plan: Plan;
  trials: ExperimentTrial[];
  progress: ExperimentProgress | undefined;
}>();

const labels = computed(() => labelPlan(props.plan));
const most = computed(() =>
  Math.max(props.plan.trialsPerTask.main, props.plan.trialsPerTask.other),
);
const legend = computed(() =>
  [...new Set([0, Math.ceil(most.value / 2), most.value])].map((count) => ({
    title: '',
    count,
    total: most.value,
  })),
);

const tally = computed(() => {
  const cells = new Map<string, { ended: number; all: number }>();
  for (const { configVersionId, taskVersionId, state } of props.trials) {
    const key = configVersionId + taskVersionId;
    const cell = cells.get(key) ?? { ended: 0, all: 0 };
    cell.all += 1;
    // One that finished its work can still wait for its grading.
    if (state === 'graded' || state === 'fault') cell.ended += 1;
    cells.set(key, cell);
  }
  return cells;
});

function cellsOf(id: string, main: boolean) {
  return props.plan.tasks
    .filter((task) => task.main === main)
    .flatMap(({ taskVersionId }, index) => {
      const cell = tally.value.get(id + taskVersionId);
      if (!cell) return [];
      const task = `${main ? 'Main' : 'Other'} task ${String(index + 1)}`;
      return [
        {
          title: `${task}: ${String(cell.ended)} of ${String(cell.all)} ended`,
          count: cell.ended,
          total: cell.all,
        },
      ];
    });
}

const rows = computed(() => {
  const { baselineId, compared } = props.plan;
  const ids = compared.map(({ configVersionId }) => configVersionId);
  if (baselineId) ids.unshift(baselineId);
  return ids.map((id) => {
    const groups = [cellsOf(id, true), cellsOf(id, false)].filter((group) => group.length > 0);
    const cells = groups.flat();
    return {
      id,
      name: labels.value.name(id),
      place: labels.value.place(id),
      groups,
      ended: cells.reduce((sum, { count }) => sum + count, 0),
      all: cells.reduce((sum, { total }) => sum + total, 0),
    };
  });
});
</script>

<template>
  <AppCard title="Progress">
    <template #aside>
      <span v-if="progress"
        >{{ progress.counts.total }} trials
        <template v-if="progress.state === 'running' && progress.remainingMs !== null">
          · About {{ Math.ceil(progress.remainingMs / 60000) }} min remaining</template
        >
      </span>
      <span>Trials ended per task</span>
      <span v-for="step in legend" :key="step.count" class="step">
        <CountCells :groups="[[step]]" :colour="configColour(0)" />
        {{ step.count }}
      </span>
    </template>
    <ul>
      <li v-for="row in rows" :key="row.id">
        <b
          ><span v-if="trials[0]?.demo">Demo · </span
          ><ConfigName :name="row.name" :place="row.place"
        /></b>
        <CountCells :groups="row.groups" :colour="configColour(row.place)" />
        <span
          ><b>{{ row.ended.toLocaleString('en') }}</b> of {{ row.all.toLocaleString('en') }}</span
        >
      </li>
    </ul>
    <p v-if="plan.tasks.some(({ main }) => !main)" class="muted">
      Main tasks first, then the other tasks.
    </p>
  </AppCard>
</template>

<style scoped>
ul {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  display: grid;
  grid-template-columns: 140px minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px 14px;
}

li > b {
  min-width: 0;
  font-weight: 500;
  overflow-wrap: anywhere;
}

.step {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

@media (max-width: 860px) {
  li {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  li > .cells {
    grid-row: 2;
    grid-column: 1 / -1;
  }
}
</style>
