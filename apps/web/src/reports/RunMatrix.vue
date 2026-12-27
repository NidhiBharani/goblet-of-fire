<script setup lang="ts">
import { experimentStateNames } from '@goblet/api/experiment';
import { computed, onMounted, ref, useTemplateRef } from 'vue';
import { RouterLink } from 'vue-router';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
import { showDayOf } from '../experiments/show-moment';
import VerdictBadge from '../experiments/VerdictBadge.vue';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import RateRange from '../ui/charts/RateRange.vue';
import ShadeCell from '../ui/charts/ShadeCell.vue';
import { measuresInOrder, splits, type Detail, type Run } from './runs';

/** Runs side by side, a column each, with every figure on the tasks they share. */
const props = defineProps<{
  runs: Run[];
  leftOutTasks: Detail['leftOutTasks'];
  projectId: string;
  selectable: boolean;
  scoring: string;
  /** The two runs were never planned as a comparison, so neither column has a verdict. */
  unplanned: boolean;
}>();
const MOST = 2;
const { query } = useAwaitingDiagnosis();
const selected = ref<string[]>([]);
/** The earlier run first, so that a change reads forward. */
const pair = computed(() => {
  const [a, b] = props.runs.filter(({ id }) => selected.value.includes(id)).map(({ id }) => id);
  return a && b ? { a, b } : undefined;
});
/** One heading over the runs of one experiment. */
const experiments = computed(() => {
  const groups: { id: string; name: string; when: string; runs: number }[] = [];
  for (const { experiment, endedAt, state } of props.runs) {
    const last = groups.at(-1);
    if (last?.id === experiment.id) last.runs += 1;
    else
      groups.push({
        ...experiment,
        when: endedAt ? showDayOf(endedAt) : experimentStateNames[state],
        runs: 1,
      });
  }
  return groups;
});
const split = ref<(typeof measuresInOrder)[number]['key']>('passRate');
const measure = computed(() => measuresInOrder.find(({ key }) => key === split.value));
/** Why there is no figure. */
const missing = (run: Run) =>
  run.state === 'completed' || run.state === 'cancelled' ? 'Unknown' : 'Pending';
const groups = computed(() =>
  splits(props.runs, props.leftOutTasks).map((group) => {
    const rows = group.rows.map((row) => ({
      ...row,
      cells: row.values.map((value, i) => {
        const run = props.runs[i];
        const figure = value?.[split.value];
        return {
          value: figure?.value,
          words: figure
            ? (measure.value?.format(figure.value) ?? '')
            : value
              ? run
                ? missing(run)
                : ''
              : run?.taskVersions.some((t) => t.taskId === row.id)
                ? 'Left out'
                : 'Not in this run',
        };
      }),
    }));
    // A rate is shaded by itself, anything else by where it stands among the others.
    const values = rows.flatMap(({ cells }) => cells.flatMap(({ value }) => value ?? []));
    const [low, high] =
      split.value === 'passRate' ? [0, 1] : [0.7 * Math.min(...values), Math.max(...values)];
    const share = (value: number | undefined) =>
      value === undefined ? undefined : high > low ? (value - low) / (high - low) : 0;
    return {
      title: group.title,
      rows: rows.map((row) => ({
        ...row,
        cells: row.cells.map((cell) => ({ ...cell, share: share(cell.value) })),
      })),
    };
  }),
);
// The newest runs stand last, and are what a person comes for.
const box = useTemplateRef<HTMLElement>('box');
onMounted(() => {
  const table = box.value?.querySelector('.scroll');
  if (table) table.scrollLeft = table.scrollWidth;
});
</script>

<template>
  <AppCard title="Run figures">
    <template #aside>
      <label class="measure"
        >Breakdown
        <select v-model="split">
          <option v-for="m in measuresInOrder" :key="m.key" :value="m.key">{{ m.label }}</option>
        </select></label
      >
      <template v-if="selectable">
        <RouterLink v-if="pair" class="button primary" :to="{ query: { ...$route.query, ...pair } }"
          >Compare runs</RouterLink
        >
        <button v-else class="button" type="button" disabled>Compare runs</button>
      </template>
    </template>
    <div ref="box" class="runs" :style="{ '--runs': runs.length }">
      <DataTable fixed>
        <thead>
          <tr>
            <td class="side"></td>
            <th v-for="e in experiments" :key="e.id" scope="colgroup" :colspan="e.runs">
              <div class="experiment">
                <RouterLink
                  class="name"
                  :to="{
                    name: 'experiment-results',
                    params: { projectId, experimentId: e.id },
                    query,
                  }"
                  >{{ e.name }}</RouterLink
                >
                <p class="muted">{{ e.when }}</p>
              </div>
            </th>
          </tr>
          <tr>
            <td class="side muted">
              {{ selectable ? 'Select two runs' : '' }}
            </td>
            <th
              v-for="r in runs"
              :key="r.id"
              scope="col"
              :class="{ chosen: selected.includes(r.id) }"
            >
              <span class="hidden-text">{{ r.experiment.name }}</span>
              <span class="run">
                <input
                  v-if="selectable"
                  v-model="selected"
                  type="checkbox"
                  :value="r.id"
                  :aria-label="'Select run ' + r.number"
                  :disabled="selected.length >= MOST && !selected.includes(r.id)"
                />
                <b v-if="r.demo">Demo · </b>
                <RouterLink
                  class="link"
                  :to="{
                    name: 'run',
                    params: { projectId, runId: r.id },
                    query: { ...query, scoring },
                  }"
                  >Run {{ r.number }}</RouterLink
                >
              </span>
              <RouterLink
                class="name"
                :to="{
                  name: 'config',
                  params: { projectId, versionId: r.configVersion.versionId },
                }"
                >{{ r.configVersion.name }} v{{ r.configVersion.number }}</RouterLink
              >
            </th>
          </tr>
        </thead>
        <tbody>
          <tr class="chart">
            <td class="side muted" aria-hidden="true">
              <div class="scale"><span>100%</span><span>50%</span><span>0%</span></div>
            </td>
            <td v-for="r in runs" :key="r.id" :class="{ chosen: selected.includes(r.id) }">
              <RateRange
                :rate="
                  r.passRate
                    ? {
                        value: r.passRate.value,
                        low: r.passRate.interval.low,
                        high: r.passRate.interval.high ?? 1,
                      }
                    : undefined
                "
              />
            </td>
          </tr>
          <template v-for="m in measuresInOrder" :key="m.key">
            <tr>
              <th scope="row" class="side">{{ m.label }}, interval</th>
              <td v-for="r in runs" :key="r.id" :class="{ chosen: selected.includes(r.id) }">
                <template v-if="r[m.key]">
                  <b>{{ m.format(r[m.key]!.value) }}</b>
                  <p class="muted">
                    {{ m.format(r[m.key]!.interval.low) }} to
                    {{
                      r[m.key]!.interval.high === null
                        ? 'no upper limit'
                        : m.format(r[m.key]!.interval.high!)
                    }}
                  </p>
                </template>
                <span v-else class="muted">{{ missing(r) }}</span>
              </td>
            </tr>
            <tr v-if="m.key === 'passRate'">
              <th scope="row" class="side">Verdict</th>
              <td v-for="r in runs" :key="r.id" :class="{ chosen: selected.includes(r.id) }">
                <VerdictBadge v-if="unplanned" verdict="no_verdict" />
                <VerdictBadge v-else-if="r.verdict" :verdict="r.verdict" />
                <span v-else class="muted">{{
                  r.role === 'baseline' ? 'Baseline' : 'Pending'
                }}</span>
                <p
                  v-if="!unplanned && r.revised && r.revised.verdict !== r.verdict"
                  class="revised"
                >
                  Revised <VerdictBadge :verdict="r.revised.verdict" />
                </p>
              </td>
            </tr>
          </template>
        </tbody>
        <tbody v-for="g in groups" :key="g.title" class="grid">
          <tr>
            <th scope="rowgroup" class="side">
              <b>{{ g.title }}</b>
            </th>
            <td
              v-for="r in runs"
              :key="r.id"
              :class="{ chosen: selected.includes(r.id) }"
              class="muted"
            ></td>
          </tr>
          <tr v-for="row in g.rows" :key="row.id">
            <th scope="row" class="side">
              {{ row.name }}
              <p v-if="row.reason" class="muted">Left out of totals. {{ row.reason }}</p>
            </th>
            <td
              v-for="(cell, i) in row.cells"
              :key="i"
              :class="{ chosen: selected.includes(runs[i]?.id ?? '') }"
            >
              <ShadeCell
                v-if="cell.share !== undefined"
                thin
                :share="cell.share"
                colour="var(--accent)"
                >{{ cell.words }}</ShadeCell
              >
              <span v-else class="muted">{{ cell.words }}</span>
            </td>
          </tr>
        </tbody>
      </DataTable>
    </div>
    <slot />
  </AppCard>
</template>

<style scoped>
/* A few runs do not spread over the card, and many scroll. */
.runs {
  --side: 240px;
  --run: 128px;

  max-width: calc(var(--side) + var(--runs) * 260px);
}

.runs :deep(table) {
  min-width: calc(var(--side) + var(--runs) * var(--run));
}

.measure {
  display: flex;
  align-items: center;
  gap: 8px;
}

th:not(.side),
td:not(.side) {
  padding-right: 4px;
  padding-left: 4px;
  text-align: center;
}

/* The name of a row stays in view beside the runs that scroll. */
.side {
  position: sticky;
  z-index: 1;
  left: 0;
  width: var(--side);
  background: var(--surface);
  text-align: left;
  overflow-wrap: anywhere;
}

thead tr:first-child > * {
  border: 0;
}

.experiment {
  padding-bottom: 5px;
  border-bottom: 2px solid var(--border-strong);
  color: var(--text);
}

.experiment p {
  font-weight: 400;
}

thead tr:last-child > * {
  vertical-align: top;
}

.run {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.chosen {
  background: var(--accent-bg);
}

.chart td {
  padding-top: 18px;
  padding-bottom: 18px;
}

.chart td:not(.side) {
  padding-right: 0;
  padding-left: 0;
}

/* Each figure in line with its line of the chart. */
.scale {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  height: 140px;
  margin: 0;
  text-align: right;
  line-height: 0;
}

.revised {
  margin-top: 4px;
}

.grid tr + tr {
  border: 0;
}

.grid td:not(.side) {
  padding-top: 2px;
  padding-bottom: 2px;
}

@media (max-width: 860px) {
  .runs {
    --side: 104px;
    --run: 113px;
  }

  /* The longest verdict fits its column. */
  td:not(.side) {
    padding-right: 0;
    padding-left: 0;
  }

  .grid td:not(.side) {
    padding: 1px;
  }
}
</style>
