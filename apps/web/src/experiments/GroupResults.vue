<script setup lang="ts">
import { agentListSchema } from '@goblet/api/agent';
import type { ExperimentAnswer } from '@goblet/api/experiment';
import type { Plan } from '@goblet/api/plan';
import { groupingNames } from '@goblet/api/plan-settings';
import { checkTypeSchema, measureNames, measureSchema } from '@goblet/api/task';
import type { ComparisonResult } from '@goblet/contracts';
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import { checkTypeNames } from '../tasks/check-types';
import AppCard from '../ui/AppCard.vue';
import ChoiceButtons from '../ui/ChoiceButtons.vue';
import ConfigName from '../ui/ConfigName.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import ShadeCell from '../ui/charts/ShadeCell.vue';
import { configColour } from '../ui/config-colour';
import type { PlanLabels } from './plan-labels';
import { displayFigure, measureLabels, type Measure } from './result-figures';
import TrialsLink from './TrialsLink.vue';
import { describeRule, showInterval, showPercent, showPoints } from './verdict-words';
import VerdictBadge from './VerdictBadge.vue';

const props = defineProps<{
  projectId: string;
  result: ComparisonResult;
  plan: Plan;
  /** The groups of the locked plan, with how many tasks each has. */
  groups: NonNullable<ExperimentAnswer['lock']>['groups'];
  labels: PlanLabels;
}>();
const {
  data: agents,
  failure,
  retry,
} = useAnswer(
  () =>
    props.plan.analysis.groupBy === 'agent' ||
    props.plan.compared.some((c) => c.verdictAgentIds?.length)
      ? '/projects/' + props.projectId + '/agents'
      : undefined,
  agentListSchema,
);
const agentName = (id: string) => agents.value?.find((agent) => agent.id === id)?.name ?? id;
const by = computed(() => props.plan.analysis.groupBy);
const title = computed(() =>
  by.value === 'measure'
    ? 'Results by what a task measures'
    : 'Results by ' + groupingNames[by.value].toLowerCase(),
);
function label(id: string) {
  if (by.value === 'agent') return agentName(id);
  if (by.value === 'grader') {
    if (id === 'rubric') return 'Rubric';
    const type = checkTypeSchema.safeParse(id);
    return type.success ? checkTypeNames[type.data] : id;
  }
  const measure = measureSchema.safeParse(id);
  return measure.success ? measureNames[measure.data] : id;
}
const route = useRoute();
const router = useRouter();
const measures: Measure[] = [
  'pass_rate',
  'main_pass_rate',
  'other_pass_rate',
  'cost_per_trial_usd',
  'median_duration_ms',
  'tokens_per_trial',
];
const selected = computed({
  get: () => measures.find((key) => key === route.query.measure) ?? 'pass_rate',
  set: (measure: Measure) => {
    void router.replace({ query: { ...route.query, measure } });
  },
});
const transpose = computed(() => route.query.rows === 'groups');
const directions = computed(() => [
  { value: 'configs', name: 'By config' },
  { value: 'groups', name: 'By ' + groupingNames[by.value].toLowerCase() },
]);
const tasksIn = (tasks: number) =>
  `${tasks.toLocaleString('en')} ${tasks === 1 ? 'task' : 'tasks'}`;
/** What stands in a row or at the head of a column: a config, with its place, or a group. */
interface Side {
  id: string;
  name: string;
  place?: number;
  tasks?: string;
}
const groupSides = computed((): Side[] => [
  {
    id: '',
    name:
      by.value === 'measure' ? 'All tasks' : 'All ' + groupingNames[by.value].toLowerCase() + 's',
    tasks: tasksIn(props.plan.tasks.length),
  },
  ...(props.result.configs[0]?.groups ?? [])
    .filter((g) => g.grouping === by.value)
    .map((g) => {
      const planned = props.groups.find((p) => p.grouping === by.value && p.group === g.group);
      return {
        id: g.group,
        name: label(g.group),
        ...(planned && { tasks: tasksIn(planned.tasks) }),
      };
    }),
]);
/** The trials behind a figure of the grid. */
function evidence(config: string, group: string, measure: Measure) {
  return {
    config,
    ...(group ? { [by.value]: group } : {}),
    main:
      measure === 'main_pass_rate' ? 'true' : measure === 'other_pass_rate' ? 'false' : undefined,
    'counts-as': 'scored',
  };
}
/** The same of the baseline and the config together, behind a change. */
const pairOf = (config: string) => [props.plan.baselineId, config].join(',');
const isRate = computed(() => selected.value.endsWith('pass_rate'));
const grid = computed(() => {
  const configs = props.result.configs.map(({ config }): Side => ({
    id: config,
    name: props.labels.name(config),
    place: props.labels.place(config),
  }));
  const rows = transpose.value ? groupSides.value : configs;
  const headers = transpose.value ? configs : groupSides.value;
  const cells = rows.map((row) =>
    headers.map((header) => {
      const [config, group] = transpose.value ? [header.id, row.id] : [row.id, header.id];
      const all = props.result.configs.find((c) => c.config === config);
      const figures = group
        ? all?.groups.find((g) => g.grouping === by.value && g.group === group)
        : all;
      return {
        colour: configColour(props.labels.place(config)),
        config,
        filters: evidence(config, group, selected.value),
        figure: figures ? displayFigure(figures, selected.value) : undefined,
      };
    }),
  );
  // A rate is shaded by itself, anything else by where it stands among the others.
  const values = cells.flat().flatMap(({ figure }) => figure?.value ?? []);
  const [low, high] = isRate.value ? [0, 1] : [0.7 * Math.min(...values), Math.max(...values)];
  const share = (value: number | undefined) =>
    value === undefined ? undefined : high > low ? (value - low) / (high - low) : 0;
  return {
    headers,
    rows: rows.map((row, r) => ({
      ...row,
      cells: (cells[r] ?? []).map((cell) => ({ ...cell, share: share(cell.figure?.value) })),
    })),
  };
});
const variation = computed(() => props.result.variations.find((v) => v.grouping === by.value));
/** The agents that were planned to have a verdict of their own. */
const planned = computed(() =>
  props.result.comparisons.flatMap(({ reference, config, groups }) => {
    if (reference !== props.plan.baselineId) return [];
    const agents = props.plan.compared.find((one) => one.configVersionId === config);
    return groups
      .filter((g) => g.grouping === 'agent' && agents?.verdictAgentIds?.includes(g.group))
      .map((group) => ({ config, group, name: agentName(group.group) }));
  }),
);
/** The groups that are too small for one, each once. */
const tooSmall = computed(() => {
  const found = new Map<string, number>();
  let needed = 0;
  for (const { groups } of props.result.comparisons) {
    for (const { grouping, group, stopped_by: rules } of groups) {
      const rule = rules.find((one) => one.rule === 'too_few_main_tasks');
      if (grouping !== by.value || !rule) continue;
      needed = rule.needed;
      found.set(group, Math.min(found.get(group) ?? Infinity, rule.main_tasks));
    }
  }
  const names = [...found].map(([group, tasks]) => `${label(group)} (${String(tasks)})`);
  return names.length === 0
    ? undefined
    : `No verdict for ${names.join(', ')}: fewer than ${String(needed)} main tasks compared.`;
});
</script>
<template>
  <AppCard
    v-if="by !== 'off' || planned.length"
    :title="by === 'off' ? 'Planned agent comparisons' : title"
  >
    <template v-if="by !== 'off'" #aside>
      <label class="measure"
        >Measure
        <select v-model="selected">
          <option v-for="key in measures" :key="key" :value="key">
            {{ measureLabels[key] }}
          </option>
        </select></label
      >
      <div role="group" aria-label="Rows">
        <ChoiceButtons
          :choices="directions"
          :chosen="transpose ? 'groups' : 'configs'"
          @choose="router.replace({ query: { ...route.query, rows: $event } })"
        />
      </div>
    </template>
    <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
    <template v-if="by !== 'off'">
      <DataTable :min-width="180 + 130 * grid.headers.length">
        <thead>
          <tr>
            <th scope="col">{{ transpose ? groupingNames[by] : 'Config' }}</th>
            <th v-for="header in grid.headers" :key="header.id" scope="col">
              <ConfigName
                v-if="header.place !== undefined"
                :name="header.name"
                :place="header.place"
              />
              <template v-else>{{ header.name }}</template>
              <p v-if="header.tasks" class="tasks">{{ header.tasks }}</p>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in grid.rows" :key="row.id">
            <th scope="row">
              <ConfigName v-if="row.place !== undefined" :name="row.name" :place="row.place" />
              <template v-else>{{ row.name }}</template>
              <p v-if="row.tasks" class="muted">{{ row.tasks }}</p>
            </th>
            <td v-for="(cell, i) in row.cells" :key="i">
              <ShadeCell :share="cell.share" :colour="cell.colour">
                <b v-if="cell.figure"
                  ><TrialsLink :filters="cell.filters">{{ cell.figure.text }}</TrialsLink></b
                >
                <b v-else>Unavailable</b>
                <p v-if="cell.figure?.change">
                  <TrialsLink
                    :filters="{ ...cell.filters, config: undefined, pair: pairOf(cell.config) }"
                    >{{ cell.figure.change }}</TrialsLink
                  >
                </p>
              </ShadeCell>
            </td>
          </tr>
        </tbody></DataTable
      >
      <p v-if="variation" class="variation">
        Largest variation in pass rate, all tasks: {{ labels.inSentence(variation.config) }} ranges
        from
        <TrialsLink :filters="evidence(variation.config, variation.lowest.group, 'pass_rate')">{{
          showPercent(variation.lowest.pass_rate)
        }}</TrialsLink>
        on {{ label(variation.lowest.group) }} to
        <TrialsLink :filters="evidence(variation.config, variation.highest.group, 'pass_rate')">{{
          showPercent(variation.highest.pass_rate)
        }}</TrialsLink>
        on {{ label(variation.highest.group) }}.
      </p>
      <p class="muted">Second line: change from the baseline. {{ tooSmall }}</p>
    </template>
    <h3 v-if="by !== 'off' && planned.length">Planned agent comparisons</h3>
    <div v-if="planned.length" class="rows">
      <div v-for="{ config, group, name } in planned" :key="config + group.group">
        <div class="planned">
          <b>{{ name }} · {{ labels.name(config) }}</b>
          <VerdictBadge :verdict="group.verdict" />
          <span v-if="group.main_tasks"
            ><TrialsLink
              :filters="{ [group.grouping]: group.group, main: 'true', pair: pairOf(config) }"
              >{{ showPoints(group.main_tasks.points) }} points</TrialsLink
            >, {{ showPercent(group.main_tasks.interval.level) }} interval
            {{ showInterval(group.main_tasks.interval) }}, on {{ group.main_tasks.tasks }} main
            tasks</span
          >
        </div>
        <p v-for="rule in group.stopped_by" :key="JSON.stringify(rule)" class="muted">
          {{ describeRule(rule, labels.inSentence) }} {{ rule.fix }}
        </p>
      </div>
    </div>
  </AppCard>
</template>
<style scoped>
.measure,
.planned {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
}

th:first-child {
  min-width: 150px;
}

thead th {
  padding-left: 12px;
}

thead th:first-child {
  padding-left: 0;
}

.tasks {
  font-weight: 400;
}

tbody tr {
  border: 0;
}

td {
  padding: 2px;
}

.variation {
  font-weight: 500;
}
</style>
