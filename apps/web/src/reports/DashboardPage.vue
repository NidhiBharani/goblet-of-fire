<script setup lang="ts">
import TableDetails from '../ui/TableDetails.vue';
import { dashboardSchema, type Dashboard } from '@goblet/api/dashboard';
import { projectBudgetSchema } from '@goblet/api/experiment-options';
import { projectListSchema } from '@goblet/api/project';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { holds, useProject, useSession } from '../access/session';
import { useAnswer } from '../api/use-answer';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
import AwaitingDiagnosisFilter from '../experiments/AwaitingDiagnosisFilter.vue';
import { dollars } from '../experiments/result-figures';
import { showDayOf } from '../experiments/show-moment';
import { showPercent, showPoints, verdictTones } from '../experiments/verdict-words';
import VerdictBadge from '../experiments/VerdictBadge.vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import { configColour } from '../ui/config-colour';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FigureStrip from '../ui/FigureStrip.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import DeploymentUsage from './DeploymentUsage.vue';
import IntervalPlot from '../ui/charts/IntervalPlot.vue';
import { counted, madeOfVersion } from '../ui/words';
import RateGrid from './RateGrid.vue';
import ConfigName from '../ui/ConfigName.vue';
import ObservedOutcomes from './ObservedOutcomes.vue';
import RunBars from './RunBars.vue';

const props = defineProps<{ projectId: string }>();
const root = computed(() => '/projects/' + props.projectId);
const session = useSession();
const project = useProject();
const { choice, query } = useAwaitingDiagnosis();
const {
  data: shown,
  failure,
  readAgain,
} = useAnswer(() => root.value + '/dashboard?awaiting-diagnosis=' + choice.value, dashboardSchema);
const { data: budget, failure: noBudget } = useAnswer(
  () => root.value + '/budget',
  projectBudgetSchema,
);
const { data: projects } = useAnswer(() => '/projects?archived=false', projectListSchema);
const demo = computed(() => projects.value?.find((p) => p.demo));
const may = (permission: Parameters<typeof holds>[1]) =>
  holds(session.value, permission, props.projectId);

const NEWEST_VERDICTS = 6;
const recent = computed(() => {
  const runs = shown.value?.runs ?? [];
  return (shown.value?.latestVerdicts.slice(0, NEWEST_VERDICTS) ?? []).map((v) => {
    const baseline = runs.find((r) => r.experiment.id === v.experimentId && r.role === 'baseline');
    const compared = runs.find(
      (r) => r.experiment.id === v.experimentId && r.configVersion.versionId === v.configVersionId,
    );
    return {
      ...v,
      reference: baseline?.configVersion.versionId,
      label:
        baseline && compared
          ? 'Run ' + String(compared.number) + ' vs run ' + String(baseline.number)
          : v.config + ' vs ' + v.baseline,
    };
  });
});
const recentGroups = computed(() =>
  Array.from(Map.groupBy(recent.value, (v) => v.experimentId).values()),
);
const hasVerdicts = computed(() => recent.value.some((v) => v.verdict !== 'inconclusive'));
const kinds: Record<Dashboard['pendingActions'][number]['kind'], string> = {
  decision: 'Decision',
  task_review: 'Task review',
  access_request: 'Access request',
};

/** The runs of the experiment that ended last, the baseline first. A config's place gives its colour. */
const latest = computed(() => {
  const ended = (shown.value?.runs ?? [])
    .filter((r) => r.state === 'completed')
    .toSorted((a, b) => (b.endedAt ?? '').localeCompare(a.endedAt ?? '') || b.number - a.number);
  return ended
    .filter((r) => r.experiment.id === ended[0]?.experiment.id)
    .toSorted((a, b) => +(b.role === 'baseline') - +(a.role === 'baseline') || a.number - b.number);
});
const colour = (configVersionId: string) => {
  const place = latest.value.findIndex((r) => r.configVersion.versionId === configVersionId);
  return place < 0 ? 'var(--config-rest)' : configColour(place);
};

/** One figure of every baseline run that ended, the oldest first. */
function trend(figure: (run: Dashboard['runs'][number]) => number | undefined, colour: string) {
  const values = (shown.value?.runs ?? [])
    .filter((r) => r.role === 'baseline' && r.state === 'completed')
    .toSorted((a, b) => (a.endedAt ?? '').localeCompare(b.endedAt ?? '') || a.number - b.number)
    .flatMap((r) => figure(r) ?? []);
  return { values, colour };
}

/** The baseline run before the latest one is what its figures are compared with. */
const earlier = computed(() =>
  (shown.value?.runs ?? [])
    .filter(
      (r) =>
        r.role === 'baseline' &&
        r.state === 'completed' &&
        r.experiment.id !== latest.value[0]?.experiment.id,
    )
    .toSorted((a, b) => (b.endedAt ?? '').localeCompare(a.endedAt ?? ''))
    .at(0),
);
function since(figure: (run: Dashboard['runs'][number]) => string | undefined) {
  const [now, before] = [latest.value[0], earlier.value];
  const old = before && figure(before);
  return [
    now ? `${now.experiment.name}, ${now.endedAt ? showDayOf(now.endedAt) : 'latest'}` : undefined,
    old ? `${old} in ${before.experiment.name} before it` : undefined,
  ]
    .filter((part) => part !== undefined)
    .join('. ');
}

const budgetFigure = computed(() => {
  const b = budget.value;
  if (!b) return { name: 'Budget used', value: 'Unavailable', note: noBudget.value ?? '' };
  const month = new Date(b.month + '-01').toLocaleDateString('en-GB', {
    month: 'long',
    timeZone: 'UTC',
  });
  const unpriced = b.unknownPriceCalls
    ? `. ${counted(b.unknownPriceCalls, 'call')} without a price`
    : '';
  const limit =
    b.amountUsd === null
      ? 'No budget set'
      : `of ${dollars(b.amountUsd)}. Alert at ${dollars(b.alertAtUsd)}`;
  return {
    name: `Budget used in ${month}`,
    value: dollars(b.spentUsd),
    note: limit + unpriced,
    share: b.amountUsd
      ? {
          value: b.spentUsd / b.amountUsd,
          mark: b.alertAtUsd === null ? undefined : b.alertAtUsd / b.amountUsd,
        }
      : undefined,
  };
});
const figures = computed(() => {
  const d = shown.value;
  if (!d) return [];
  const { baselinePassRate: rate, costPerTrial: cost, liveUsage: usage } = d;
  return [
    // Before the first run there is no baseline to give a figure of.
    ...(latest.value.length
      ? [
          {
            name: 'Baseline pass rate',
            value: rate.value === null ? 'No pass rate' : showPercent(rate.value),
            note: since((r) => (r.passRate && showPercent(r.passRate.value)) || undefined),
            trend: trend((r) => r.passRate?.value, configColour(0)),
          },
          {
            name: 'Baseline cost per trial',
            value: (cost.estimated ? '≈ ' : '') + dollars(cost.value),
            note:
              cost.estimated && d.traceCost
                ? `Average across all ${String(latest.value[0]?.totalTrials)} baseline trials using recorded usage. Experiment total ≈ ${dollars(d.traceCost.usd)} for ${String(d.traceCost.priced)} of ${String(d.traceCost.calls)} calls.`
                : since((r) => (r.costPerTrial && dollars(r.costPerTrial.value)) || undefined),
            trend: trend((r) => r.costPerTrial?.value, configColour(1)),
          },
        ]
      : []),
    {
      name: 'Deployment calls, last 7 days',
      value: (usage.value ?? 0).toLocaleString('en'),
      unit: usage.value === 1 ? 'call' : 'calls',
      note: `${counted(usage.chats, 'chat')}. ${counted(usage.deployments, 'deployment')} in use`,
      trend: usage.value ? { values: usage.callsByDay, colour: configColour(2) } : undefined,
    },
    budgetFigure.value,
  ];
});

const agents = computed(() => [
  ...new Map(
    shown.value?.byConfigAndAgent.flatMap((row) => row.agents.map((a) => [a.id, a] as const)),
  ).values(),
]);
const grid = computed(() =>
  latest.value.flatMap(({ configVersion }, place) => {
    const { versionId, name } = configVersion;
    const row = shown.value?.byConfigAndAgent.find((r) => r.configVersionId === versionId);
    const rates = agents.value.map(
      ({ id }) => row?.agents.find((a) => a.id === id)?.passRate?.value,
    );
    if (!row) return [];
    const madeOf = madeOfVersion(configVersion);
    return [{ id: versionId, name, madeOf, place, rates: [row.passRate?.value, ...rates] }];
  }),
);
const trialsOf = (config: string, agent: string | undefined) => ({
  name: 'experiment-trials',
  params: { projectId: props.projectId, experimentId: latest.value[0]?.experiment.id },
  query: { ...query.value, config, agent, 'counts-as': 'scored' },
});
</script>

<template>
  <PageHead title="Dashboard">
    <span class="muted">{{ project?.name }}</span>
    <template v-if="shown?.runs.length" #actions><AwaitingDiagnosisFilter /></template>
  </PageHead>
  <ErrorNote v-if="failure" what="Dashboard" :retry="readAgain">
    {{ failure }} Running experiments are not affected.
  </ErrorNote>
  <LoadingState v-else-if="!shown || (!budget && !noBudget)" :cards="[92, 330, 260, 260]"
    >Loading dashboard…</LoadingState
  >
  <template v-else>
    <section v-if="shown.decisionRequired" aria-label="Decision required">
      <AppNote tone="warn">
        <b class="due">Decision required: {{ shown.decisionRequired.name }}</b>
        {{ shown.decisionRequired.recommendation }}
        <span class="muted version"
          >Version {{ shown.decisionRequired.number }}, published
          {{ showDayOf(shown.decisionRequired.since) }}.</span
        >
        <template #actions
          ><RouterLink
            class="button"
            :class="{ primary: may('report.decide') }"
            :to="{ path: shown.decisionRequired.openAt, query }"
            >Review report</RouterLink
          ></template
        >
      </AppNote>
    </section>
    <EmptyState v-if="!shown.runs.length" title="No results yet">
      Verdicts and pass rates appear here after the first experiment.
      <template #actions
        ><RouterLink
          class="button"
          :class="{ primary: may('experiment.run') }"
          :to="root + '/experiments'"
          >{{ may('experiment.run') ? 'Plan an experiment' : 'View experiments' }}</RouterLink
        ><RouterLink v-if="demo" class="button" :to="'/projects/' + demo.id + '/experiments'"
          >Explore the demo</RouterLink
        ></template
      >
    </EmptyState>
    <FigureStrip :figures />
    <ObservedOutcomes :key="projectId" :runs="shown.runs" :project-id />
    <AppCard v-if="shown.runs.length" title="Pass rate by run">
      <template #aside
        >Original scoring
        <RouterLink
          class="link"
          :to="{ path: root + '/runs', query: { ...query, scoring: 'original' } }"
          >All runs</RouterLink
        ></template
      >
      <div class="toolbar" role="group" aria-label="Run colours">
        <ConfigName
          v-for="(run, place) in latest"
          :key="run.id"
          :place
          :name="run.role === 'baseline' ? 'Baseline' : run.configVersion.name"
        />
        <ConfigName
          v-if="
            shown.runs.some(
              (run) =>
                !latest.some((r) => r.configVersion.versionId === run.configVersion.versionId),
            )
          "
          :place="latest.length + 4"
          name="Earlier configs"
        />
      </div>
      <RunBars :key="projectId" :runs="shown.runs" :colour :query />
    </AppCard>
    <div class="columns">
      <AppCard
        v-if="grid.length"
        :title="agents.length ? 'Pass rate by config and agent' : 'Pass rate by config'"
      >
        <template #aside
          >{{ latest[0]?.experiment.name }}
          <RouterLink v-if="latest[0]" class="link" :to="{ path: latest[0].openAt, query }"
            >View results</RouterLink
          ></template
        >
        <RateGrid :rows="grid" :columns="agents">
          <template #default="{ row, column, text }"
            ><RouterLink class="name" :to="trialsOf(row, column)">{{ text }}</RouterLink></template
          >
        </RateGrid>
        <p class="muted">Second line: change from the baseline, in points.</p>
      </AppCard>
      <AppCard title="Pending actions">
        <p v-if="!shown.pendingActions.length" class="muted">Nothing is waiting.</p>
        <ul v-else class="rows">
          <li v-for="a in shown.pendingActions" :key="a.openAt + a.name" class="action">
            <div>
              <RouterLink class="name" :to="a.openAt">{{ a.name }}</RouterLink>
              <p class="muted">{{ kinds[a.kind] }}</p>
            </div>
            <div class="number">
              <!-- Only those who may decide are shown a decision. -->
              <b v-if="a.kind === 'decision'">You</b><template v-else>{{ a.waitsFor }}</template>
              <p class="muted">{{ showDayOf(a.since) }}</p>
            </div>
          </li>
        </ul>
      </AppCard>
      <AppCard v-if="recent.length" :title="hasVerdicts ? 'Latest verdicts' : 'Latest comparisons'">
        <template #aside
          ><RouterLink class="link" :to="{ path: root + '/experiments', query }"
            >View experiments</RouterLink
          ></template
        >
        <DataTable class="verdicts" fixed>
          <thead>
            <tr>
              <th scope="col" class="comparison">Comparison</th>
              <th v-if="hasVerdicts" scope="col" class="verdict">Verdict</th>
              <th scope="col" class="scale">
                <span class="ends"
                  ><span>Worse</span><span>No change</span><span>Better</span></span
                >
              </th>
              <th scope="col" class="number points">Points, interval</th>
              <th scope="col" class="number date">Completed</th>
            </tr>
          </thead>
          <tbody v-for="group in recentGroups" :key="group[0]?.experimentId">
            <tr>
              <th scope="rowgroup" :colspan="hasVerdicts ? 5 : 4" class="experiment-name">
                <span class="table-preview" :title="group[0]?.name">{{ group[0]?.name }}</span>
              </th>
            </tr>
            <tr v-for="v in group" :key="v.configVersionId">
              <th scope="row">
                <RouterLink
                  class="name"
                  :title="v.config + ' vs ' + v.baseline"
                  :to="{
                    path: v.openAt,
                    query: { ...query, config: v.configVersionId, reference: v.reference },
                  }"
                  >{{ v.label }}</RouterLink
                >
              </th>
              <td v-if="hasVerdicts"><VerdictBadge :verdict="v.verdict">—</VerdictBadge></td>
              <template v-if="v.interval && v.points !== null">
                <td class="scale">
                  <IntervalPlot
                    :low="100 * v.interval.low"
                    :high="100 * v.interval.high"
                    :value="v.points"
                    :tone="verdictTones[v.verdict]"
                  />
                </td>
                <td class="number">
                  <b>{{ showPoints(v.points) }}</b>
                  <p class="muted">
                    {{ showPoints(100 * v.interval.low) }} to
                    {{ showPoints(100 * v.interval.high) }}
                  </p>
                </td>
              </template>
              <template v-else>
                <td class="scale muted">
                  <TableDetails
                    :fold="v.reasons.length > 1"
                    :summary="counted(v.reasons.length, 'reason')"
                    >{{ v.reasons.join(' ') || 'No interval' }}</TableDetails
                  >
                </td>
                <td class="number muted">Not reported</td>
              </template>
              <td class="number">{{ v.endedAt ? showDayOf(v.endedAt) : '—' }}</td>
            </tr>
          </tbody>
        </DataTable>
      </AppCard>
    </div>
    <DeploymentUsage
      v-if="may('deployment.view') && !project?.demo"
      :project-id
      :deployments="shown.deployments"
      :budget
    />
  </template>
</template>

<style scoped>
.due {
  margin-right: 8px;
  color: var(--warn);
}

.action {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 10px;
  overflow-wrap: anywhere;
}

.action:first-child {
  padding-top: 0;
}

.action:last-child {
  padding-bottom: 0;
}

.action .number {
  text-align: right;
}

/* The tables on the left need a little more than two thirds. */
@media (min-width: 861px) {
  .columns {
    grid-template-columns: minmax(0, 2.3fr) minmax(0, 1fr);
  }
}

.version {
  margin-left: 8px;
}

.experiment-name {
  background: var(--quiet);
  text-align: left;
}

.comparison {
  width: 22%;
}

.verdict {
  width: 20%;
}

.points {
  width: 17%;
}

.date {
  width: 14%;
}

.verdicts :deep(table) {
  min-width: 660px;
}

/* On a phone the figures come before their drawing. */
@media (max-width: 860px) {
  .verdicts :deep(table) {
    min-width: 412px;
  }

  .scale {
    display: none;
  }

  .verdicts :is(th, td) {
    padding-inline: 5px;
  }

  .verdicts :is(th, td):first-child {
    padding-left: 0;
  }

  .comparison {
    width: 108px;
  }

  .verdict {
    width: 125px;
  }

  .points {
    width: 97px;
  }

  .date {
    width: auto;
  }
}

.ends {
  display: flex;
  justify-content: space-between;
  white-space: nowrap;
}
</style>
