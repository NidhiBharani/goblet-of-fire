<script setup lang="ts">
import type { Dashboard } from '@goblet/api/dashboard';
import { computed } from 'vue';
import { showPercent, showPoints } from '../experiments/verdict-words';
import DataTable from '../ui/DataTable.vue';

type Metric = 'passRate' | 'tokensPerTrial' | 'medianTime' | 'reliability';
type Evidence = Pick<Dashboard['runs'][number], Metric | 'number' | 'scoredTrials' | 'totalTrials'>;
const props = defineProps<{ reference: Evidence; compared: Evidence }>();
const metrics: { key: Metric; title: string; detail: string; format: (value: number) => string }[] =
  [
    { key: 'passRate', title: 'Accuracy', detail: 'Mean task pass rate', format: showPercent },
    {
      key: 'tokensPerTrial',
      title: 'Token use',
      detail: 'Mean per trial',
      format: (n) => n.toLocaleString('en', { maximumFractionDigits: 1 }),
    },
    {
      key: 'medianTime',
      title: 'Latency',
      detail: 'Median model and tool time',
      // Model and tool times are whole milliseconds. Even trial counts can give a half-ms median.
      format: (ms) =>
        ms < 1000
          ? ms.toLocaleString('en', { maximumFractionDigits: 1 }) + ' ms'
          : (ms / 1000).toLocaleString('en', { maximumFractionDigits: 4 }) + ' s',
    },
    {
      key: 'reliability',
      title: 'Reliability',
      detail: 'Tasks graded on first attempt',
      format: showPercent,
    },
  ];

function change(key: Metric) {
  const a = props.reference[key]?.value;
  const b = props.compared[key]?.value;
  if (a === undefined || b === undefined) return 'Unknown';
  if (a === b) return 'Observed tie';
  const delta = b - a;
  if (key === 'passRate' || key === 'reliability') {
    return Math.abs(delta) < 0.0005 ? 'Under 0.1 point apart' : showPoints(delta * 100) + ' points';
  }
  if (a === 0) return 'Up from zero';
  const fraction = Math.abs(delta) / a;
  const size = fraction < 0.0005 ? 'Under 0.1%' : showPercent(fraction);
  if (key === 'tokensPerTrial') return size + (delta < 0 ? ' fewer tokens' : ' more tokens');
  return size + (delta < 0 ? ' less time' : ' more time');
}
const rows = computed(() =>
  metrics.map(({ key, title, detail, format }) => ({
    title,
    detail,
    change: change(key),
    values: [props.reference, props.compared].map((run) => {
      const figure = run[key];
      if (!figure) return { text: 'Unknown' };
      const { low, high, level } = figure.interval;
      const counts =
        key === 'reliability' && run.reliability
          ? ' · ' + String(run.reliability.clean) + ' of ' + String(run.reliability.total)
          : '';
      return {
        text: format(figure.value) + counts,
        range:
          showPercent(level) +
          ' interval · ' +
          format(low) +
          ' to ' +
          (high === null ? 'unbounded' : format(high)),
      };
    }),
  })),
);
</script>

<template>
  <DataTable class="outcomes" :min-width="650">
    <thead>
      <tr>
        <th scope="col">Measure</th>
        <th v-for="run in [reference, compared]" :key="run.number" scope="col" class="number">
          Run {{ run.number }}
          <span v-if="run.totalTrials !== undefined" class="muted">
            · {{ run.scoredTrials }} of {{ run.totalTrials }} trials included</span
          >
        </th>
        <th scope="col" class="number">Run {{ compared.number }} vs {{ reference.number }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="row in rows" :key="row.title">
        <th scope="row">
          {{ row.title }}
          <p class="muted">{{ row.detail }}</p>
        </th>
        <td v-for="(v, i) in row.values" :key="i" class="number">
          <b>{{ v.text }}</b>
          <p v-if="v.range" class="muted">{{ v.range }}</p>
        </td>
        <td class="number">
          <b>{{ row.change }}</b>
        </td>
      </tr>
    </tbody>
  </DataTable>
  <details class="muted">
    <summary>How to read these results</summary>
    <p>
      Accuracy, tokens and latency use scored trials on shared tasks. Tokens include input and
      output. Latency excludes rate-limit waits. Missing usage stays unknown.
    </p>
    <p>
      Reliability includes every task in each run. All its trials must reach a pass or wrong-answer
      grade on their first attempt. A crash, retry or missing grade counts against reliability.
    </p>
    <p>
      Intervals describe each run separately. Reliability uses a Wilson interval over tasks. An
      observed tie means the values matched here. Only the planned accuracy comparison has a
      statistical verdict.
    </p>
  </details>
</template>

<style scoped>
.outcomes .muted {
  font-weight: 400;
  font-size: 12px;
}
summary {
  cursor: pointer;
}
details p {
  margin-top: 6px;
}
</style>
