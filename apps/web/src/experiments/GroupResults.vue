<script setup lang="ts">
import TrialsLink from './TrialsLink.vue';
import { agentListSchema } from '@goblet/api/agent';
import type { Plan } from '@goblet/api/plan';
import { groupingNames } from '@goblet/api/plan-settings';
import { checkTypeSchema, measureNames, measureSchema } from '@goblet/api/task';
import type { ComparisonResult } from '@goblet/contracts';
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import { checkTypeNames } from '../tasks/check-types';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import ChoiceButtons from '../ui/ChoiceButtons.vue';
import { displayFigure, measureLabels, type Measure } from './result-figures';
import { showPercent, showPoints, describeRule } from './verdict-words';
import VerdictBadge from './VerdictBadge.vue';

const props = defineProps<{
  projectId: string;
  result: ComparisonResult;
  plan: Plan;
  nameOf: (id: string) => string;
}>();
const { data: agents, failure } = useAnswer(
  () => '/projects/' + props.projectId + '/agents',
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
const columns = computed(() => [
  {
    id: '',
    name:
      by.value === 'measure' ? 'All tasks' : 'All ' + groupingNames[by.value].toLowerCase() + 's',
  },
  ...(props.result.configs[0]?.groups ?? [])
    .filter((g) => g.grouping === by.value)
    .map((g) => ({ id: g.group, name: label(g.group) })),
]);
function filters(config: string, group: string, measure: Measure) {
  return {
    config,
    ...(group ? { [by.value]: group } : {}),
    main:
      measure === 'main_pass_rate' ? 'true' : measure === 'other_pass_rate' ? 'false' : undefined,
    'counts-as': 'scored',
  };
}
const grid = computed(() => {
  const configs = props.result.configs.map(({ config }) => ({
    id: config,
    name: props.nameOf(config),
  }));
  const rows = transpose.value ? columns.value : configs;
  const headers = transpose.value ? configs : columns.value;
  return {
    headers,
    rows: rows.map((row) => ({
      ...row,
      cells: headers.map((header) => {
        const [config, group] = transpose.value ? [header.id, row.id] : [row.id, header.id];
        const all = props.result.configs.find((c) => c.config === config);
        const figures = group
          ? all?.groups.find((g) => g.grouping === by.value && g.group === group)
          : all;
        return figures
          ? {
              ...displayFigure(figures, selected.value),
              filters: filters(config, group, selected.value),
            }
          : undefined;
      }),
    })),
  };
});
const variation = computed(() => props.result.variations.find((v) => v.grouping === by.value));
const notes = computed(() =>
  props.result.comparisons.flatMap((c) =>
    c.groups.flatMap((g) => {
      const planned =
        g.grouping === 'agent' &&
        props.plan.compared
          .find((item) => item.configVersionId === c.config)
          ?.verdictAgentIds?.includes(g.group);
      const tooFew = g.stopped_by.find((rule) => rule.rule === 'too_few_main_tasks');
      if (!planned && !(tooFew && g.grouping === by.value)) return [];
      return [
        {
          config: c.config,
          group: g,
          name: planned ? agentName(g.group) : label(g.group),
          planned,
          tooFew,
        },
      ];
    }),
  ),
);
</script>
<template>
  <section
    v-if="by !== 'off' || notes.length"
    class="card stack"
    :aria-label="by === 'off' ? 'Planned agent comparisons' : title"
  >
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <template v-if="by !== 'off'">
      <div class="controls">
        <h2>{{ title }}</h2>
        <label
          >Measure
          <select v-model="selected">
            <option v-for="key in measures" :key="key" :value="key">
              {{ measureLabels[key] }}
            </option>
          </select></label
        >
        <ChoiceButtons
          :choices="directions"
          :chosen="transpose ? 'groups' : 'configs'"
          @choose="router.replace({ query: { ...route.query, rows: $event } })"
        />
      </div>
      <DataTable>
        <thead>
          <tr>
            <th scope="col">{{ transpose ? groupingNames[by] : 'Config' }}</th>
            <th v-for="header in grid.headers" :key="header.id" scope="col">{{ header.name }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in grid.rows" :key="row.id">
            <th scope="row">{{ row.name }}</th>
            <td v-for="(cell, i) in row.cells" :key="i">
              <div class="cell">
                <TrialsLink v-if="cell" :filters="cell.filters"
                  ><b>{{ cell.text }}</b></TrialsLink
                ><b v-else>Unavailable</b>
                <p v-if="cell?.change">
                  <TrialsLink
                    :filters="{
                      ...cell.filters,
                      config: undefined,
                      pair: [plan.baselineId, cell.filters.config].join(','),
                    }"
                    >{{ cell.change }}</TrialsLink
                  >
                </p>
              </div>
            </td>
          </tr>
        </tbody></DataTable
      >
      <p v-if="variation">
        Largest variation in pass rate across all tasks · {{ nameOf(variation.config) }} ranges from
        <TrialsLink
          :filters="{ ...filters(variation.config, variation.lowest.group, 'pass_rate') }"
          >{{ showPercent(variation.lowest.pass_rate) }}</TrialsLink
        >
        on {{ label(variation.lowest.group) }} to
        <TrialsLink
          :filters="{ ...filters(variation.config, variation.highest.group, 'pass_rate') }"
          >{{ showPercent(variation.highest.pass_rate) }}</TrialsLink
        >
        on {{ label(variation.highest.group) }}.
      </p>
      <p class="muted">
        The second line shows the change from the baseline. Only planned agent comparisons can carry
        a separate verdict.
      </p>
    </template>
    <h2 v-else>Planned agent comparisons</h2>
    <div
      v-for="{ config, group, name, planned, tooFew } in notes"
      :key="config + group.grouping + group.group"
    >
      <b>{{ name }} · {{ nameOf(config) }}</b>
      <template v-if="planned">
        <VerdictBadge :verdict="group.verdict" />
        <span v-if="group.main_tasks"
          ><TrialsLink
            :filters="{
              [group.grouping]: group.group,
              main: 'true',
              pair: [plan.baselineId, config].join(','),
            }"
            >{{ showPoints(group.main_tasks.points) }} points on {{ group.main_tasks.tasks }} main
            tasks</TrialsLink
          ></span
        >
        <p v-for="rule in group.stopped_by" :key="JSON.stringify(rule)">
          <TrialsLink
            :filters="{
              [group.grouping]: group.group,
              main: 'true',
              pair: [plan.baselineId, config].join(','),
            }"
            >{{ describeRule(rule, nameOf) }}</TrialsLink
          >
          {{ rule.fix }}
        </p></template
      >
      <span v-else-if="tooFew">
        · No verdict.
        <TrialsLink
          :filters="{
            [group.grouping]: group.group,
            main: 'true',
            pair: [plan.baselineId, config].join(','),
          }"
          >{{ describeRule(tooFew, nameOf) }}</TrialsLink
        ></span
      >
    </div>
  </section>
</template>
<style scoped>
.controls {
  display: flex;
  align-items: center;
  gap: 8px 16px;
  flex-wrap: wrap;
}
h2 {
  margin-right: auto;
}
.cell {
  text-align: center;
  border-radius: 4px;
  background: var(--accent-bg);
  padding: 4px 8px;
  white-space: nowrap;
}
td {
  padding: 4px;
}
</style>
