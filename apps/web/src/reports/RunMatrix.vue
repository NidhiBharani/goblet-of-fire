<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue';
import { RouterLink } from 'vue-router';
import { useMatrixLibrary } from '../experiments/matrix';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
import VerdictBadge from '../experiments/VerdictBadge.vue';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import { configColour } from '../ui/config-colour';
import { harnessName, inWords, counted, configVersionName } from '../ui/words';
import RateRange from '../ui/charts/RateRange.vue';
import ShadeCell from '../ui/charts/ShadeCell.vue';
import {
  endOf,
  isOver,
  measuresInOrder,
  missingFigure,
  splits,
  traceFigure,
  type Detail,
  type Run,
} from './runs';

/** Runs side by side, a column each, with every figure on the tasks they share. */
const props = defineProps<{
  runs: Run[];
  leftOutTasks: Detail['leftOutTasks'];
  projectId: string;
  selectable: boolean;
  /** The two runs were never planned as a comparison, so neither column has a verdict. */
  unplanned: boolean;
}>();
const hasVerdicts = computed(
  () =>
    props.unplanned ||
    props.runs.some(
      (r) =>
        !isOver(r.state) ||
        (r.verdict && r.verdict !== 'inconclusive') ||
        (r.revised && r.revised.verdict !== 'inconclusive'),
    ),
);
const { library } = useMatrixLibrary(props.projectId);
const sources = computed(() => {
  const versions = [...(library.value?.models ?? []), ...(library.value?.harnesses ?? [])];
  const pins = new Map(versions.map((v) => [v.versionId, v]));
  return props.runs.map(({ configVersion: v }) =>
    [v.modelConfigVersionId, v.harnessConfigVersionId].flatMap((id) => {
      const pin = id && pins.get(id);
      if (!pin) return [];
      const kind = 'model' in pin ? 'model-configs' : 'harness-configs';
      return [
        {
          name: configVersionName(pin),
          short:
            'model' in pin
              ? pin.name.split(' | ')[0]
              : harnessName(v.harness.name) +
                ' · ' +
                inWords(v.settings.thinkingEffort ?? 'default'),
          path:
            '/projects/' + props.projectId + '/' + kind + '/' + pin.configId + '/' + pin.versionId,
        },
      ];
    }),
  );
});
const MOST = 2;
const { query } = useAwaitingDiagnosis();
const selected = ref<string[]>([]);
/** The earlier run first, so that a change reads forward. */
const pair = computed(() => {
  const [a, b] = props.runs
    .filter(({ id }) => selected.value.includes(id))
    .sort((a, b) => a.number - b.number)
    .map(({ id }) => id);
  return a && b ? { a, b } : undefined;
});
/** One heading over the runs of one experiment. */
const experiments = computed(() => {
  const groups: {
    id: string;
    name: string;
    when: string;
    runs: number;
    taskSet: string;
    tasks: number;
  }[] = [];
  for (const run of props.runs) {
    const { experiment } = run;
    const last = groups.at(-1);
    if (last?.id === experiment.id) last.runs += 1;
    else
      groups.push({
        ...experiment,
        when: endOf(run),
        runs: 1,
        taskSet: run.taskSet ? configVersionName(run.taskSet) : 'Individual tasks',
        tasks: run.byTask.length,
      });
  }
  return groups;
});
const split = ref<(typeof measuresInOrder)[number]['key']>('passRate');
const measure = computed(() => measuresInOrder.find(({ key }) => key === split.value));
const parts = computed(() => splits(props.runs, props.leftOutTasks, props.selectable));
const groups = computed(() =>
  parts.value.groups.map((group) => {
    const rows = group.rows.map((row) => ({
      ...row,
      cells: row.values.map((value, i) => {
        const run = props.runs[i];
        const figure = value?.[split.value];
        const trace = value && traceFigure(value, split.value);
        const missing = row.versions && !row.versions[i];
        const excluded =
          run &&
          props.leftOutTasks.some(
            (t) => t.taskId === row.id && t.experimentId === run.experiment.id,
          );

        return {
          version: row.versions?.[i],
          value: figure?.value ?? trace?.value,
          partial: trace?.partial,
          words: figure
            ? (measure.value?.format(figure.value) ?? '')
            : trace
              ? trace.text
              : missing
                ? '—'
                : row.reason || excluded
                  ? 'Left out'
                  : missingFigure(run?.state ?? '', split.value),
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
// More runs than fit scroll, in columns that are as wide as a whole number of them needs.
const box = useTemplateRef<HTMLElement>('box');
const column = ref<number>();
async function fit() {
  if (!box.value) return;
  const style = getComputedStyle(box.value);
  const [side, least] = ['--side', '--least'].map((name) =>
    Number.parseFloat(style.getPropertyValue(name)),
  );
  if (!side || !least) return;
  const room = Math.max(least, box.value.clientWidth - side);
  const before = column.value;
  column.value = room / Math.max(1, Math.floor(room / least));
  await nextTick();
  const table = box.value.querySelector('.scroll');
  if (!table) return;
  // Open at the latest experiment and keep the same column on resize.
  table.scrollLeft = before ? Math.round(table.scrollLeft / before) * column.value : 0;
}
const resized = new ResizeObserver(() => {
  // In the next frame, as this changes the height of what is observed.
  requestAnimationFrame(() => void fit());
});
onMounted(() => {
  if (box.value) resized.observe(box.value);
});
onBeforeUnmount(() => {
  resized.disconnect();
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
    <div
      ref="box"
      class="runs"
      :class="{ many: runs.length > 6 }"
      :style="{ '--runs': runs.length, '--column': column && column + 'px' }"
    >
      <DataTable fixed>
        <thead>
          <tr>
            <td class="side"></td>
            <th v-for="e in experiments" :key="e.id" scope="colgroup" :colspan="e.runs">
              <div class="experiment">
                <div>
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
              </div>
            </th>
          </tr>
          <tr>
            <td class="side muted">
              {{ selectable ? 'Select two runs' : '' }}
            </td>
            <th
              v-for="(r, index) in runs"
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
                    query,
                  }"
                  >Run {{ r.number }}</RouterLink
                >
              </span>
              <template v-if="sources[index]?.length === 2">
                <template v-for="(source, i) in sources[index]" :key="source.path">
                  <span v-if="i" class="hidden-text"> / </span>
                  <RouterLink
                    class="name table-preview"
                    :title="source.name"
                    :aria-label="source.name"
                    :to="source.path"
                    >{{ source.name.length > 28 ? source.short : source.name }}</RouterLink
                  >
                </template>
              </template>
              <RouterLink
                v-else
                class="name table-preview"
                :title="r.configVersion.name"
                :to="{
                  name: 'experiment-results',
                  params: { projectId, experimentId: r.experiment.id },
                  query: { ...query, config: r.configVersion.versionId },
                }"
                >{{ r.configVersion.name }}</RouterLink
              >
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="runs.some((r) => r.taskSet)">
            <th class="side" scope="row">Task set</th>
            <td v-for="e in experiments" :key="e.id" :colspan="e.runs" class="task-set">
              {{ e.taskSet }}
              <p v-if="selectable" class="muted">{{ counted(e.tasks, 'shared task') }}</p>
            </td>
          </tr>
          <tr class="chart">
            <td class="side muted" aria-hidden="true">
              <div class="scale"><span>100%</span><span>50%</span><span>0%</span></div>
            </td>
            <td v-for="(r, i) in runs" :key="r.id" :class="{ chosen: selected.includes(r.id) }">
              <RateRange
                :bar="configColour(r.configPlace ?? i)"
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
                  <p class="muted interval">
                    {{ m.format(r[m.key]!.interval.low) }} to
                    {{
                      r[m.key]!.interval.high === null
                        ? 'no upper limit'
                        : m.format(r[m.key]!.interval.high!)
                    }}
                  </p>
                </template>
                <template v-else-if="traceFigure(r, m.key)">
                  <b>{{ traceFigure(r, m.key)?.text }}</b>
                  <p class="muted">{{ traceFigure(r, m.key)?.partial }}</p>
                </template>
                <span v-else class="muted">{{ missingFigure(r.state, m.key) }}</span>
              </td>
            </tr>
            <tr v-if="m.key === 'passRate' && hasVerdicts">
              <th scope="row" class="side">Verdict</th>
              <td v-for="r in runs" :key="r.id" :class="{ chosen: selected.includes(r.id) }">
                <VerdictBadge v-if="unplanned && isOver(r.state)" verdict="no_verdict" narrow />
                <VerdictBadge v-else-if="r.verdict" :verdict="r.verdict" narrow>—</VerdictBadge>
                <span v-else class="muted">{{
                  r.role === 'reference'
                    ? 'Reference'
                    : r.role === 'baseline'
                      ? 'Baseline'
                      : 'Pending'
                }}</span>
                <p
                  v-if="!unplanned && r.revised && r.revised.verdict !== r.verdict"
                  class="revised"
                >
                  <template v-if="r.revised.verdict === 'inconclusive'"
                    >The original verdict no longer holds.</template
                  >
                  <template v-else
                    >Revised <VerdictBadge :verdict="r.revised.verdict" narrow
                  /></template>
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
              <p v-if="cell.partial" class="muted">{{ cell.partial }}</p>
              <p v-if="cell.version" class="muted">
                <RouterLink
                  v-if="runs[i]"
                  class="name"
                  :to="{
                    name: 'experiment-results',
                    params: { projectId, experimentId: runs[i].experiment.id },
                    query: {
                      ...query,
                      config: runs[i].configVersion.versionId,
                      task: cell.version.versionId,
                    },
                  }"
                  >Task v{{ cell.version.number }}</RouterLink
                >
              </p>
            </td>
          </tr>
        </tbody>
      </DataTable>
    </div>
    <p v-if="runs.some((r) => r.trace)" class="muted">
      ≈ uses recorded usage and available rates, including reported cache discounts. Partial figures
      include only calls with recorded usage.
    </p>
    <p v-if="parts.unshared" class="muted">
      {{ counted(parts.unshared, 'task') }}
      {{ parts.unshared === 1 ? 'is' : 'are' }} not in every run and not in these figures. Scoring,
      below, names {{ parts.unshared === 1 ? 'it' : 'them' }}.
    </p>
  </AppCard>
</template>

<style scoped>
/* A few runs do not spread over the card, and many scroll. */
.runs {
  --side: 240px;
  --least: 144px;

  max-width: calc(var(--side) + var(--runs) * 260px);
}

.runs :deep(table) {
  min-width: calc(var(--side) + var(--runs) * var(--column, var(--least)));
}

.many {
  --preview-lines: 2;
  --side: 156px;
  --least: 144px;
}

.measure {
  display: flex;
  align-items: center;
  gap: 8px;
}

th:not(.side),
td:not(.side) {
  padding-right: 8px;
  padding-left: 8px;
  overflow-wrap: anywhere;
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

/* Covers what scrolls by in the margin of the box. */
.side::before {
  position: absolute;
  inset: 0 100% 0 -4px;
  background: var(--surface);
  content: '';
}

thead tr:first-child > * {
  border: 0;
}

.experiment {
  padding-bottom: 5px;
  border-bottom: 2px solid var(--border-strong);
  color: var(--text);
}

/* The name of an experiment stays in view while its first runs are behind the names of the rows. */
.experiment > div {
  position: sticky;
  left: calc(var(--side) + 4px);
  width: fit-content;
  margin: 0 auto;
}

.interval {
  text-wrap: balance;
}

.task-set {
  border-bottom: 1px solid var(--border);
}

.task-set + .interval {
  text-wrap: balance;
}

.task-set {
  border-left: 1px solid var(--border);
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
    --least: 144px;
  }

  td:not(.side) {
    padding-right: 0;
    padding-left: 0;
  }

  .grid td:not(.side) {
    padding: 1px;
  }
}
</style>
