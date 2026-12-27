<script setup lang="ts">
import type { LocationQueryRaw } from 'vue-router';
import { type Report, configName } from './report';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import IntervalPlot from '../ui/charts/IntervalPlot.vue';
import { showPoints, showPercent } from '../experiments/verdict-words';
import { dollars, measureLabels, displayFigure, type Measure } from '../experiments/result-figures';
import VerdictBadge from '../experiments/VerdictBadge.vue';
import { computed } from 'vue';
const props = defineProps<{ report: Report; trials: { path: string; query: LocationQueryRaw } }>();
function evidence(filters: LocationQueryRaw = {}) {
  return { path: props.trials.path, query: { ...props.trials.query, ...filters } };
}
const comparisons = computed(() =>
  props.report.comparison?.comparisons.map((c) => ({
    ...c,
    main: c.main_tasks,
    link: evidence({ main: 'true', pair: [props.report.setup.baselineId, c.config].join(',') }),
  })),
);
const measures: Measure[] = [
  'pass_rate',
  'cost_per_trial_usd',
  'cost_per_passed_task_usd',
  'median_duration_ms',
  'tokens_per_trial',
];
</script>
<template>
  <AppCard title="Results">
    <template #aside
      ><RouterLink v-if="report.spend" class="link" :to="trials"
        >Experiment spend · {{ dollars(report.spend.total.actualUsd)
        }}{{ report.spend.total.incomplete ? ' (incomplete)' : '' }}</RouterLink
      ></template
    >
    <p v-if="!report.comparison">Results will appear when the experiment is complete.</p>
    <div v-for="c in comparisons" :key="c.config" class="stack">
      <div class="toolbar">
        <strong>{{ configName(report, c.config) }} against baseline</strong
        ><VerdictBadge :verdict="c.verdict" />
      </div>
      <template v-if="c.main">
        <div class="fields">
          <RouterLink class="link" :to="evidence({ main: 'true', config: report.setup.baselineId })"
            >Baseline {{ showPercent(c.main.baseline_pass_rate) }}</RouterLink
          >
          <RouterLink class="link" :to="evidence({ main: 'true', config: c.config })"
            >Compared {{ showPercent(c.main.config_pass_rate) }}</RouterLink
          >
          <RouterLink class="link" :to="c.link"
            >{{ showPoints(c.main.points) }} points ·
            {{ showPercent(c.main.interval.level) }} interval
            {{ showPoints(100 * c.main.interval.low) }} to
            {{ showPoints(100 * c.main.interval.high) }}</RouterLink
          >
        </div>
        <IntervalPlot
          v-if="report.number"
          :low="100 * c.main.interval.low"
          :high="100 * c.main.interval.high"
          :value="c.main.points"
          :axis="{ below: 'Worse than baseline', above: 'Better than baseline' }"
        />
      </template>
      <p v-if="c.verdict === 'inconclusive'">
        The observed difference could be due to chance.
        {{ report.findings.find((f) => f.config === c.config)?.words }}
      </p>
      <p v-for="rule in c.stopped_by" :key="rule.rule">
        <RouterLink class="link" :to="c.link">{{ rule.fix }}</RouterLink>
      </p>
    </div>
  </AppCard>
  <AppCard title="Hypothesis and setup">
    <p class="quoted">{{ report.hypothesis }}</p>
    <dl class="values">
      <dt>Configs</dt>
      <dd>
        <p v-for="c in report.configs" :key="c.versionId">
          <RouterLink class="link" :to="evidence({ config: c.versionId })"
            >{{ configName(report, c.versionId) }} · {{ c.harness.name }} {{ c.harness.version }} ×
            {{ c.model }}</RouterLink
          >
          {{ report.setup.baselineId === c.versionId ? '· Baseline' : '' }}
        </p>
      </dd>
      <dt>Tasks</dt>
      <dd>
        <RouterLink class="link" :to="trials"
          >{{ report.n.tasks }} tasks<template
            v-if="report.results.state === 'worked out' && report.results.taskSetNumber"
          >
            · {{ report.results.taskSetName }} v{{ report.results.taskSetNumber }}</template
          ></RouterLink
        >
        ·
        <RouterLink class="link" :to="evidence({ main: 'true' })"
          >{{ report.n.mainTasks }} main tasks</RouterLink
        >
      </dd>
      <dt>Trials (N)</dt>
      <dd>
        <RouterLink class="link" :to="trials">{{ report.n.trials }} trials</RouterLink> ·
        <RouterLink class="link" :to="evidence({ main: 'true' })"
          >{{ report.setup.trialsPerTask.main }} per main task</RouterLink
        ><template v-if="report.n.mainTasks < report.n.tasks">
          ·
          <RouterLink class="link" :to="evidence({ main: 'false' })"
            >{{ report.setup.trialsPerTask.other }} per other task</RouterLink
          ></template
        >
      </dd>
      <template v-if="report.results.state === 'worked out'"
        ><dt>Scoring</dt>
        <dd>
          <RouterLink class="link" :to="trials"
            >Score version {{ report.results.scoreVersion ?? 1 }}
            {{ report.results.realModel }}</RouterLink
          >
        </dd></template
      >
    </dl></AppCard
  >
  <template v-if="report.comparison">
    <AppCard title="Cost and latency">
      <DataTable :min-width="540"
        ><thead>
          <tr>
            <th>Measure</th>
            <th class="number" v-for="r in report.comparison.configs" :key="r.config">
              {{ configName(report, r.config) }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="m in measures" :key="m">
            <th scope="row">{{ measureLabels[m] }}</th>
            <td class="number" v-for="r in report.comparison.configs" :key="r.config">
              <RouterLink class="link" :to="evidence({ config: r.config, 'counts-as': 'scored' })"
                >{{ displayFigure(r, m).text }}
                <p class="muted">{{ displayFigure(r, m).range }}</p></RouterLink
              >
            </td>
          </tr>
        </tbody></DataTable
      >
      <RouterLink v-if="report.spend" class="link" :to="trials"
        >Agents {{ dollars(report.spend.agents.actualUsd) }} · Judge
        {{ dollars(report.spend.judge.actualUsd) }} · Retries
        {{ dollars(report.spend.retries.actualUsd) }}</RouterLink
      >
    </AppCard>
    <AppCard title="Results by agent">
      <DataTable
        ><thead>
          <tr>
            <th>Config</th>
            <th class="number" v-for="a in report.agents" :key="a.id">{{ a.name }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in report.resultsByAgent" :key="row.configVersionId">
            <th scope="row">{{ configName(report, row.configVersionId) }}</th>
            <td class="number" v-for="a in report.agents" :key="a.id">
              <RouterLink class="link" :to="evidence({ config: row.configVersionId, agent: a.id })"
                ><template v-for="m in row.agents.filter((m) => m.id === a.id)" :key="m.id">{{
                  m.pass_rate.state === 'known' ? showPercent(m.pass_rate.value) : 'No pass rate'
                }}</template></RouterLink
              >
            </td>
          </tr>
        </tbody></DataTable
      >
    </AppCard>
  </template>
</template>
