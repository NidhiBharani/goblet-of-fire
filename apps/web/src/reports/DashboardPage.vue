<script setup lang="ts">
import { computed } from 'vue';
import { dashboardSchema } from '@goblet/api/dashboard';
import { projectBudgetSchema } from '@goblet/api/experiment-options';
import { projectSchema } from '@goblet/api/project';
import { z } from 'zod';
import { holds, useSession, useProject } from '../access/session';
import { useAnswer } from '../api/use-answer';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
import AwaitingDiagnosisFilter from '../experiments/AwaitingDiagnosisFilter.vue';
import { showPercent, showPoints, showInterval, verdictTones } from '../experiments/verdict-words';
import { showDayOf } from '../experiments/show-moment';
import { dollars } from '../experiments/result-figures';
import VerdictBadge from '../experiments/VerdictBadge.vue';
import AppCard from '../ui/AppCard.vue';
import PageHead from '../ui/PageHead.vue';
import FigureStrip from '../ui/FigureStrip.vue';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import LoadingState from '../ui/LoadingState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import StateBadge from '../ui/StateBadge.vue';
import ShareBar from '../ui/charts/ShareBar.vue';
import IntervalPlot from '../ui/charts/IntervalPlot.vue';
import { inWords } from '../ui/words';

const props = defineProps<{ projectId: string }>();
const root = computed(() => '/projects/' + props.projectId);
const session = useSession(),
  project = useProject();
const { choice, query } = useAwaitingDiagnosis();
const {
  data: d,
  failure,
  readAgain,
} = useAnswer(() => root.value + '/dashboard?awaiting-diagnosis=' + choice.value, dashboardSchema);
const {
  data: budget,
  failure: budgetError,
  readAgain: retryBudget,
} = useAnswer(() => root.value + '/budget', projectBudgetSchema);
const { data: projects } = useAnswer(
  () => '/projects?archived=false',
  projectSchema.extend({ demo: z.boolean().optional() }).array(),
);
const demo = computed(() => projects.value?.find((p) => p.demo));
function period(text: string) {
  return /^\d{4}-\d\d-\d\dT/.test(text) ? showDayOf(text) : text;
}
const figures = computed(() => {
  const b = budget.value;
  if (!d.value || !b) return [];
  const { baselinePassRate: rate, costPerTrial: cost, liveUsage: usage } = d.value;
  return [
    {
      name: 'Baseline pass rate',
      value: rate.value === null ? 'Unavailable' : showPercent(rate.value),
      note: period(rate.period),
    },
    { name: 'Cost per trial', value: dollars(cost.value), note: period(cost.period) },
    {
      name: 'Live usage · ' + usage.period,
      value: String(usage.value ?? 'Unknown'),
      unit: 'calls',
      note: String(usage.chats) + ' chats across ' + String(usage.agents) + ' agents',
    },
    {
      name: 'Budget used · ' + b.month + ' UTC',
      value: b.amountUsd === null ? 'No budget set' : dollars(b.spentUsd),
      note:
        (b.amountUsd === null
          ? dollars(b.spentUsd) + ' spent'
          : 'of ' + dollars(b.amountUsd) + ' · Alert at ' + dollars(b.alertAtUsd)) +
        (b.unknownPriceCalls ? ' · ' + String(b.unknownPriceCalls) + ' calls without prices' : ''),
    },
  ];
});
const agents = computed(() =>
  Array.from(
    new Map(
      d.value?.byConfigAndAgent.flatMap((row) => row.agents.map((a) => [a.id, a.name] as const)),
    ),
  ),
);
function config(id: string) {
  return d.value?.runs.find((r) => r.configVersion.versionId === id)?.configVersion.name;
}
</script>
<template>
  <PageHead title="Dashboard"
    ><span class="muted">{{ project?.name }}</span
    ><template #actions><AwaitingDiagnosisFilter /></template
  ></PageHead>
  <ErrorNote v-if="failure || budgetError"
    >Dashboard unavailable. {{ failure || budgetError
    }}<template #actions
      ><button
        class="button"
        @click="
          readAgain();
          retryBudget();
        "
      >
        Try again
      </button></template
    ></ErrorNote
  >
  <LoadingState v-else-if="!d || !budget">Loading dashboard…</LoadingState>
  <template v-else>
    <AppCard v-if="d.decisionRequired" title="Decision required">
      <template #aside
        ><RouterLink class="button primary" :to="{ path: d.decisionRequired.openAt, query }"
          >Review report</RouterLink
        ></template
      >
      <strong>{{ d.decisionRequired.name }}</strong>
      <p>{{ d.decisionRequired.recommendation }}</p>
      <span class="muted"
        >Published {{ showDayOf(d.decisionRequired.since) }} · Version
        {{ d.decisionRequired.number }}</span
      >
    </AppCard>
    <EmptyState v-else-if="!d.runs.length" title="No runs yet">
      <RouterLink v-if="demo" class="link" :to="'/projects/' + demo.id + '/experiments'"
        >Explore the demo with a canned model</RouterLink
      >
      <template #actions
        ><RouterLink class="link" :to="root + '/experiments'">{{
          holds(session, 'experiment.run', projectId) ? 'Plan an experiment' : 'View experiments'
        }}</RouterLink></template
      >
    </EmptyState>
    <FigureStrip :figures />
    <div class="columns">
      <div class="column">
        <AppCard v-if="d.runs.length" title="Pass rate by run">
          <template #aside
            ><RouterLink
              class="link"
              :to="{ path: root + '/runs', query: { ...query, scoring: 'original' } }"
              >Compare runs</RouterLink
            ></template
          >
          <DataTable :max-rows="8" :min-width="480">
            <thead>
              <tr>
                <th>Run · Original scoring</th>
                <th>What was tried</th>
                <th class="number">Pass rate</th>
                <th>Verdict</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in d.runs" :key="r.id">
                <th scope="row">
                  <RouterLink class="name" :to="{ path: r.openAt, query }"
                    >{{ r.number }} · {{ r.experiment.name }}</RouterLink
                  >
                  <p class="muted">{{ r.configVersion.name }} v{{ r.configVersion.number }}</p>
                </th>
                <td>
                  {{ r.whatWasTried }}
                  <p class="muted">{{ r.endedAt ? showDayOf(r.endedAt) : inWords(r.state) }}</p>
                </td>
                <td class="number">
                  <template v-if="r.passRate"
                    >{{ showPercent(r.passRate.value)
                    }}<ShareBar :share="r.passRate.value" thin /></template
                  ><template v-else>—</template>
                </td>
                <td>
                  <StateBadge v-if="r.role === 'baseline'" tone="neutral">Baseline</StateBadge
                  ><VerdictBadge v-else :verdict="r.verdict" />
                </td>
              </tr></tbody
          ></DataTable>
        </AppCard>
        <AppCard v-if="d.byConfigAndAgent.length" title="Pass rate by config and agent">
          <DataTable
            ><thead>
              <tr>
                <th>Config</th>
                <th class="number">All agents</th>
                <th class="number" v-for="[id, name] in agents" :key="id">{{ name }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in d.byConfigAndAgent" :key="row.configVersionId">
                <th scope="row">{{ config(row.configVersionId) }}</th>
                <td class="number">{{ row.passRate ? showPercent(row.passRate.value) : '—' }}</td>
                <td class="number" v-for="[id] in agents" :key="id">
                  <template v-for="a in row.agents.filter((a) => a.id === id)" :key="a.id"
                    ><template v-if="a.passRate"
                      >{{ showPercent(a.passRate.value)
                      }}<ShareBar :share="a.passRate.value" thin /></template
                    ><template v-else>—</template></template
                  >
                </td>
              </tr>
            </tbody></DataTable
          >
        </AppCard>
      </div>
      <div class="column">
        <AppCard title="Pending actions"
          ><p v-if="!d.pendingActions.length" class="muted">Nothing pending</p>
          <div class="split" v-for="a in d.pendingActions" :key="a.openAt + a.name">
            <RouterLink class="name" :to="a.openAt">{{ a.name }}</RouterLink><span class="muted"
              >{{ inWords(a.kind) }} · {{ a.waitsFor }} · {{ showDayOf(a.since) }}</span
            >
          </div>
        </AppCard>
        <AppCard v-if="d.latestVerdicts.length" title="Latest verdicts">
          <DataTable :max-rows="6"
            ><thead>
              <tr>
                <th>Comparison</th>
                <th>Verdict</th>
                <th class="number">Points, interval</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="v in d.latestVerdicts" :key="v.experimentId + v.configVersionId">
                <td>
                  <RouterLink class="name" :to="{ path: v.openAt, query }"
                    >{{ v.config }} vs {{ v.baseline }}</RouterLink
                  >
                  <p class="muted">{{ v.name }} · {{ v.endedAt && showDayOf(v.endedAt) }}</p>
                </td>
                <td><VerdictBadge :verdict="v.verdict" /></td>
                <td class="number">
                  <template v-if="v.interval && v.points !== null"
                    >{{ showPoints(v.points) }} · {{ showInterval(v.interval)
                    }}<IntervalPlot
                      :low="100 * v.interval.low"
                      :high="100 * v.interval.high"
                      :value="v.points"
                      :tone="verdictTones[v.verdict]" /></template
                  ><template v-else>—</template>
                </td>
              </tr>
            </tbody></DataTable
          >
        </AppCard>
        <AppCard title="Live configs"
          ><p v-if="!d.liveConfigs.length" class="muted">No agents yet</p>
          <div class="split" v-for="a in d.liveConfigs" :key="a.id">
            <strong>{{ a.name }}</strong><span v-if="a.live"
              >{{ a.live.name }} v{{ a.live.number }}</span
            ><StateBadge v-else tone="warn">Nothing live</StateBadge>
          </div></AppCard
        >
      </div>
    </div>
  </template>
</template>
