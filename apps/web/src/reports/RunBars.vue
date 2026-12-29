<script setup lang="ts">
import type { Dashboard } from '@goblet/api/dashboard';
import { computed } from 'vue';
import { RouterLink, type LocationQueryRaw } from 'vue-router';
import { showPercent } from '../experiments/verdict-words';
import VerdictBadge from '../experiments/VerdictBadge.vue';
import DataTable from '../ui/DataTable.vue';
import RateRange from '../ui/charts/RateRange.vue';
import { percent } from '../ui/charts/scale';
import { endOf, isOver, missingFigure } from './runs';

type Run = Dashboard['runs'][number];
/** The pass rate of every run, oldest first, under each experiment what it tried and its verdicts. */
const props = defineProps<{
  runs: Run[];
  /** The colour of a config, by its version. */
  colour: (configVersionId: string) => string;
  /** The filters of this page, for the pages it opens. */
  query: LocationQueryRaw;
}>();

const COLUMN = 92;
/** A few runs do not spread over the card. */
const WIDEST = 160;
const experiments = computed(() => {
  const groups = new Map<string, Run[]>();
  for (const run of props.runs) {
    const group = groups.get(run.experiment.id);
    if (group) group.push(run);
    else groups.set(run.experiment.id, [run]);
  }
  return [...groups.values()].flatMap((runs) => (runs[0] ? [{ first: runs[0], runs }] : []));
});
/** Runs of one experiment stand together, even when two experiments ran at once. */
const hasVerdicts = computed(() =>
  props.runs.some(
    (r) => r.role !== 'baseline' && (!isOver(r.state) || r.verdict !== 'inconclusive'),
  ),
);
const ordered = computed(() => experiments.value.flatMap(({ runs }) => runs));
/** An interval has no upper end when the API could not work one out. */
const top = (rate: NonNullable<Run['passRate']>) => rate.interval.high ?? 1;
</script>

<template>
  <DataTable
    fixed
    :min-width="40 + COLUMN * ordered.length"
    :style="{ maxWidth: 40 + WIDEST * ordered.length + 'px' }"
  >
    <tbody>
      <tr>
        <th scope="row" class="scale">
          <span class="hidden-text">Pass rate</span>
          <div class="muted" aria-hidden="true">
            <span>100%</span><span>50%</span><span>0%</span>
          </div>
        </th>
        <td v-for="run in ordered" :key="run.id" class="plot">
          <div>
            <template v-if="run.passRate">
              <RateRange
                :rate="{
                  value: run.passRate.value,
                  low: run.passRate.interval.low,
                  high: top(run.passRate),
                }"
                :bar="colour(run.configVersion.versionId)"
              />
              <b :style="{ bottom: percent(100 * Math.max(run.passRate.value, top(run.passRate))) }"
                >{{ showPercent(run.passRate.value)
                }}<span class="hidden-text">
                  , interval {{ showPercent(run.passRate.interval.low) }} to
                  {{ showPercent(top(run.passRate)) }}</span
                ></b
              >
            </template>
            <template v-else
              ><RateRange /><span class="muted none">{{
                missingFigure(run.state, 'passRate')
              }}</span></template
            >
          </div>
        </td>
      </tr>
      <tr>
        <th scope="row"><span class="hidden-text">Config</span></th>
        <td v-for="run in ordered" :key="run.id" class="config">
          <RouterLink
            class="link"
            :to="{
              name: 'run',
              params: { runId: run.id },
              query: { ...query, scoring: 'original' },
            }"
            >Run {{ run.number }}</RouterLink
          >
          <p class="table-preview" :title="run.configVersion.name">{{ run.configVersion.name }}</p>
        </td>
      </tr>
      <tr v-if="hasVerdicts">
        <th scope="row"><span class="hidden-text">Verdict</span></th>
        <td v-for="run in ordered" :key="run.id" class="verdict">
          <span v-if="run.role === 'baseline'" class="muted">Baseline</span>
          <VerdictBadge v-else-if="isOver(run.state)" :verdict="run.verdict" narrow>—</VerdictBadge>
          <span v-else class="muted">Pending</span>
        </td>
      </tr>
      <tr>
        <th scope="row"><span class="hidden-text">Experiment</span></th>
        <td
          v-for="{ first, runs: group } in experiments"
          :key="first.experiment.id"
          :colspan="group.length"
          class="experiment"
        >
          <div>
            <RouterLink class="name" :to="{ path: first.openAt, query }">{{
              first.experiment.name
            }}</RouterLink>
            <p class="muted">
              {{ endOf(first) }}
            </p>
            <p v-if="first.whatWasTried" class="muted tried" :title="first.whatWasTried">
              {{ first.whatWasTried }}
            </p>
          </div>
        </td>
      </tr>
    </tbody>
  </DataTable>
</template>

<style scoped>
th {
  position: sticky;
  left: 0;
  z-index: 1;
  width: 40px;
  background: var(--surface);
  padding: 0;
}

/* Covers what scrolls by in the margin of the box. */
th::before {
  position: absolute;
  inset: 0 100% 0 -4px;
  background: var(--surface);
  content: '';
}

td {
  padding: 0;
  text-align: center;
  vertical-align: top;
}

tr + tr {
  border: 0;
}

/* Room above for the figure of a rate of 100%. */
.scale,
.plot {
  padding-top: 24px;
}

/* The lowest figure reaches into the next row. */
.scale {
  z-index: 2;
}

.scale > div {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  margin: -9px 0;
  height: 158px;
}

.plot > div {
  position: relative;
}

.plot b {
  position: absolute;
  left: 0;
  width: 100%;
}

.none {
  position: absolute;
  inset: auto 0 4px;
}

.config {
  padding: 6px 6px 4px;
  font-weight: 500;
  overflow-wrap: anywhere;
}

.verdict {
  padding: 0 2px 8px;
}

.experiment > div {
  margin: 0 6px;
  padding: 6px 0 0;
  border-top: 1px solid var(--border-strong);
  overflow-wrap: anywhere;
}

.tried {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
</style>
