<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import PageHead from '../ui/PageHead.vue';
import AppCard from '../ui/AppCard.vue';
import ChoiceButtons from '../ui/ChoiceButtons.vue';
import ValueChange from '../ui/ValueChange.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import EmptyState from '../ui/EmptyState.vue';
import PlanSelection from '../configs/PlanSelection.vue';
import AwaitingDiagnosisFilter from '../experiments/AwaitingDiagnosisFilter.vue';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
import VerdictBadge from '../experiments/VerdictBadge.vue';
import { showPercent, showPoints } from '../experiments/verdict-words';
import { visible } from './trail';
import { runsAnswer, type Run } from './runs';
import RunMatrix from './RunMatrix.vue';
import RunVersions from './RunVersions.vue';
import EvaluationTabs from './EvaluationTabs.vue';
const props = defineProps<{ projectId: string; runId?: string }>();
const route = useRoute(),
  router = useRouter();
const { choice, query } = useAwaitingDiagnosis();
const scoring = computed(() => (route.query.scoring === 'original' ? 'original' : 'current'));
const pair = computed(() => !props.runId && !!route.query.a && !!route.query.b);
const list = computed(() => !props.runId && !pair.value);
const root = computed(() => '/projects/' + props.projectId);
const filters = ['config', 'model', 'harness', 'agent', 'config-version'];
const { data, failure } = useAnswer(() => {
  const params = new URLSearchParams({
    scoring: scoring.value,
    'awaiting-diagnosis': choice.value,
  });
  for (const key of pair.value ? ['a', 'b'] : props.runId ? [] : filters) {
    const value = route.query[key];
    if (typeof value === 'string' && value) params.set(key, value);
  }
  return (
    root.value +
    '/runs' +
    (props.runId ? '/' + encodeURIComponent(props.runId) : pair.value ? '/compare' : '') +
    '?' +
    params.toString()
  );
}, runsAnswer);
const runs = computed(() =>
  !data.value
    ? []
    : 'runs' in data.value
      ? data.value.runs
      : 'a' in data.value
        ? [data.value.a, data.value.b]
        : [data.value],
);
const experiments = computed(() => [
  ...new Map(runs.value.map((r) => [r.experiment.id, r.experiment.name])),
]);
const choices = shallowRef<Run[]>([]);
watch(root, () => {
  choices.value = [];
});
watch(
  runs,
  (rows) => {
    if (list.value && (!choices.value.length || filters.every((k) => !route.query[k])))
      choices.value = rows;
  },
  { immediate: true },
);
const fields = computed(() => {
  const configs = choices.value.map((r) => r.configVersion);
  return [
    { label: 'Config', key: 'config', options: new Map(configs.map((c) => [c.configId, c.name])) },
    {
      label: 'Model',
      key: 'model',
      options: new Map(configs.map((c) => [c.modelEntryId, c.model])),
    },
    {
      label: 'Harness',
      key: 'harness',
      options: new Map(configs.map((c) => [c.harness.name, c.harness.name])),
    },
    {
      label: 'Agent',
      key: 'agent',
      options: new Map(
        choices.value.flatMap((r) =>
          r.taskVersions.map((t) => [t.agent.id, t.agent.name] as const),
        ),
      ),
    },
  ];
});
function change(key: string, value: string) {
  void router.replace({ query: { ...route.query, [key]: value || undefined } });
}
function setFilter(key: string, event: Event) {
  if (event.target instanceof HTMLSelectElement) change(key, event.target.value);
}
</script>
<template>
  <PageHead :title="runId && data && 'id' in data ? 'Run ' + data.number : 'Runs'">
    <template #actions
      ><RouterLink class="button" :to="root + '/history'">View change history</RouterLink></template
    ></PageHead
  >
  <EvaluationTabs :project-id />
  <AppCard>
    <div v-if="list" class="fields">
      <label class="field" v-for="f in fields" :key="f.key"
        >{{ f.label }}
        <select class="input" :value="route.query[f.key] ?? ''" @change="setFilter(f.key, $event)">
          <option value="">All</option>
          <option v-for="[id, name] in f.options" :key="id" :value="id">{{ name }}</option>
        </select></label
      >
    </div>
    <div class="toolbar">
      <ChoiceButtons
        :chosen="scoring"
        :choices="[
          { name: 'Current scoring', value: 'current' },
          { name: 'Original scoring', value: 'original' },
        ]"
        @choose="change('scoring', $event)"
      />
      <AwaitingDiagnosisFilter />
      <RouterLink
        v-if="!list || filters.some((k) => route.query[k])"
        class="link"
        :to="{ name: 'runs', params: { projectId }, query: { ...query, scoring } }"
        >All runs</RouterLink
      >
    </div>
  </AppCard>
  <ErrorNote v-if="failure">{{ failure }}</ErrorNote><LoadingState v-else-if="!data" />
  <EmptyState v-else-if="!runs.length" title="No matching runs"
    >Clear the filters or start an experiment.</EmptyState
  >
  <template v-else>
    <RunVersions v-if="'id' in data" :run="data" :project-id />
    <RunMatrix
      :key="$route.fullPath"
      :project-id
      :runs
      :left-out-tasks="data.leftOutTasks"
      :scoring
      :selectable="list"
      :unplanned="'a' in data && !data.planned"
    />
    <AppCard v-if="data.leftOutTasks.length || 'runs' in data" title="Scoring">
      <template v-if="'runs' in data"
        ><p>
          {{ data.sharedTasks.length }} shared tasks in totals. Recorded verdicts stay as given.
        </p>
        <p v-for="t in data.sharedTasks.filter((t) => t.rescored)" :key="t.name">
          {{ t.name }} · Rescored with current checks
        </p></template
      >
      <p v-for="t in data.leftOutTasks" :key="t.taskId">
        <strong>{{ t.name }}</strong> · Left out of totals. {{ t.why }}
      </p>
      <div v-if="data.leftOutTasks.some((t) => t.rescore)" class="page-actions">
        <RouterLink
          v-for="[id, name] in experiments"
          :key="id"
          class="link"
          :to="{ name: 'experiment-validity', params: { projectId, experimentId: id }, query }"
          >Rescore saved replies · {{ name }}</RouterLink
        >
      </div>
    </AppCard>
    <AppCard v-if="'a' in data" :title="'Run ' + data.a.number + ' and run ' + data.b.number">
      <template #aside
        ><VerdictBadge
          v-if="!data.planned || data.verdict"
          :verdict="data.verdict ?? 'no_verdict'"
        /><span v-else>Pending</span></template
      >
      <template v-if="data.planned"
        ><p>
          Planned comparison against run
          {{ data.a.role === 'baseline' ? data.a.number : data.b.number }}.
        </p>
        <RouterLink
          class="link"
          :to="{
            name: 'experiment-report',
            params: { projectId, experimentId: data.a.experiment.id },
            query,
          }"
          >Experiment report</RouterLink
        ></template
      >
      <template v-else
        ><p>This comparison was not planned. Only planned comparisons receive a verdict.</p>
        <PlanSelection
          v-if="data.a.configVersion.versionId !== data.b.configVersion.versionId"
          :project-id
          :versions="[data.a.configVersion, data.b.configVersion]"
        />
        <p v-else>The same config version ran twice.</p></template
      >
      <div class="columns even">
        <div class="stack">
          <h2>Config changes</h2>
          <p v-if="!data.differences.length">No changes</p>
          <p v-for="(d, i) in data.differences" :key="i">
            {{ d.name }} <ValueChange :before="visible(d.before)" :after="visible(d.after)" />
          </p>
        </div>
        <div class="stack">
          <h2>Largest task changes</h2>
          <p v-if="!data.taskChanges.some((t) => t.change)">No movement on shared tasks.</p>
          <p v-for="t in data.taskChanges.filter((t) => t.change).slice(0, 4)" :key="t.taskId">
            {{ t.name }} · {{ showPercent(t.before) }} → {{ showPercent(t.after) }} ·
            {{ showPoints(t.change * 100) }} points
          </p>
        </div>
      </div>
    </AppCard>
  </template>
</template>
