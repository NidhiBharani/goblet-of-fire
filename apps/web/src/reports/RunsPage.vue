<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import PageHead from '../ui/PageHead.vue';
import AppCard from '../ui/AppCard.vue';
import ChoiceButtons from '../ui/ChoiceButtons.vue';
import FormField from '../ui/FormField.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import EmptyState from '../ui/EmptyState.vue';
import AwaitingDiagnosisFilter from '../experiments/AwaitingDiagnosisFilter.vue';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
import { showDayOf } from '../experiments/show-moment';
import { counted, harnessName } from '../ui/words';
import RunComparison from './RunComparison.vue';
import { groupExperiments, runsAnswer, type Run } from './runs';
import RunMatrix from './RunMatrix.vue';
import RunVersions from './RunVersions.vue';
import EvaluationTabs from './EvaluationTabs.vue';
const props = defineProps<{ projectId: string; runId?: string }>();
const route = useRoute(),
  router = useRouter();
const { choice, query } = useAwaitingDiagnosis();
/** Runs side by side are measured alike. One run opens as it was scored, whatever changed since. */
const scoring = computed(() => {
  const chosen = route.query.scoring;
  if (chosen === 'original' || chosen === 'current') return chosen;
  return props.runId ? 'original' : 'current';
});
/** Back to the list, with the scoring only if a person chose one. */
const toList = computed(() => ({
  name: 'runs',
  params: { projectId: props.projectId },
  query: { ...query.value, scoring: route.query.scoring },
}));
const pair = computed(() => !props.runId && !!route.query.a && !!route.query.b);
const list = computed(() => !props.runId && !pair.value);
const root = computed(() => '/projects/' + props.projectId);
const filters = ['config', 'model', 'harness', 'agent', 'config-version'];
const { data, failure, retry } = useAnswer(() => {
  const params = new URLSearchParams({
    scoring: scoring.value,
    'awaiting-diagnosis': choice.value,
  });
  if (list.value) params.set('scope', 'experiment');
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
      ? groupExperiments(data.value.runs).flatMap((group) => group.runs)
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
      options: new Map(configs.map((c) => [c.harness.name, harnessName(c.harness.name)])),
    },
    {
      label: 'Agent',
      key: 'agent',
      options: new Map(
        choices.value.flatMap((r) =>
          r.taskVersions.flatMap(({ agent }) => (agent ? [[agent.id, agent.name] as const] : [])),
        ),
      ),
    },
  ].filter((f) => f.key !== 'agent' || f.options.size);
});
const filtered = computed(() => filters.some((key) => route.query[key]));
const title = computed(() => {
  if (props.runId)
    return data.value && 'id' in data.value ? 'Run ' + String(data.value.number) : 'Run';
  return data.value && 'a' in data.value
    ? `Runs ${String(data.value.a.number)} and ${String(data.value.b.number)}`
    : 'Runs';
});
/** How many runs there are and over which days. */
const period = computed(() => {
  if (!list.value || !runs.value.length) return undefined;
  const days = runs.value.flatMap((r) => r.endedAt ?? []).sort();
  const [first, last] = [days[0], days.at(-1)].map((at) => at && showDayOf(at));
  const when = !first ? '' : first === last ? ', ' + first : `, ${first} to ${last ?? ''}`;
  return counted(runs.value.length, 'run') + when;
});
/** The tasks left out of the totals, together where the reason is one. */
const leftOut = computed(() => {
  const reasons = new Map<string, string[]>();
  const names = new Map(experiments.value);
  for (const { why, name, experimentId } of data.value?.leftOutTasks ?? []) {
    const experiment = experimentId && names.get(experimentId);
    const key = experiment ? experiment + ' · ' + why : why;
    reasons.set(key, [...(reasons.get(key) ?? []), name]);
  }
  return [...reasons];
});
/** Only what a rescoring could bring back into the totals. */
const rescorable = computed(() => data.value?.leftOutTasks.some((t) => t.rescore));
function change(key: string, value: string) {
  void router.replace({ query: { ...route.query, [key]: value || undefined } });
}
function setFilter(key: string, event: Event) {
  if (event.target instanceof HTMLSelectElement) change(key, event.target.value);
}
</script>
<template>
  <PageHead :title="title">
    <template v-if="!list" #breadcrumb
      ><RouterLink :to="toList">Runs</RouterLink> / {{ title }}</template
    >
    <span v-if="period" class="muted">{{ period }}</span>
    <template #actions
      ><div class="page-actions">
        <RouterLink class="button" :to="root + '/history'">View change history</RouterLink>
      </div></template
    ></PageHead
  >
  <EvaluationTabs :project-id />
  <AppCard>
    <div v-if="list" class="fields">
      <FormField v-for="f in fields" :key="f.key" v-slot="{ field }" :label="f.label">
        <select v-bind="field" :value="route.query[f.key] ?? ''" @change="setFilter(f.key, $event)">
          <option value="">All</option>
          <option v-for="[id, name] in f.options" :key="id" :value="id">{{ name }}</option>
        </select>
      </FormField>
    </div>
    <div class="toolbar">
      <div role="group" aria-label="Scoring in use">
        <ChoiceButtons
          :chosen="scoring"
          :choices="[
            { name: 'Current scoring', value: 'current' },
            { name: 'Original scoring', value: 'original' },
          ]"
          @choose="change('scoring', $event)"
        />
      </div>
      <AwaitingDiagnosisFilter />
      <RouterLink v-if="!list || filtered" class="link" :to="toList">{{
        list ? 'Clear filters' : 'All runs'
      }}</RouterLink>
    </div>
  </AppCard>
  <ErrorNote v-if="failure" what="Runs" :retry>{{ failure }}</ErrorNote><LoadingState
    v-else-if="!data"
  />
  <EmptyState v-else-if="!runs.length" :title="filtered ? 'No matching runs' : 'No runs yet'">
    {{
      filtered
        ? 'No run matches these filters.'
        : 'Each config of an experiment is a run, from the moment it starts.'
    }}
    <template #actions>
      <RouterLink v-if="filtered" class="button" :to="toList">Clear filters</RouterLink>
      <RouterLink v-else class="button" :to="root + '/experiments'">Experiments</RouterLink>
    </template>
  </EmptyState>
  <template v-else>
    <RunComparison v-if="'a' in data" :pair="data" :project-id />
    <RunVersions v-if="'id' in data" :run="data" :project-id />
    <RunMatrix
      :key="$route.fullPath"
      :project-id
      :runs
      :left-out-tasks="data.leftOutTasks"
      :selectable="list"
      :unplanned="'a' in data && !data.planned"
    />
    <AppCard v-if="data.leftOutTasks.length || 'runs' in data" title="Scoring">
      <template v-if="'runs' in data">
        <p v-if="experiments.length > 1">
          Each experiment uses the tasks shared by its visible runs. Select two runs to compare only
          their common tasks.
        </p>
        <p v-else>
          Totals cover {{ counted(data.sharedTasks.length, 'shared task') }}. Recorded verdicts stay
          as given.
        </p>
        <p v-if="data.sharedTasks.some((t) => t.rescored)">
          Rescored with their current checks:
          {{
            data.sharedTasks
              .filter((t) => t.rescored)
              .map((t) => t.name)
              .join('; ')
          }}.
        </p>
      </template>
      <details v-if="data.leftOutTasks.length">
        <summary>{{ counted(data.leftOutTasks.length, 'task') }} left out of totals</summary>
        <ul class="rows">
          <li v-for="[why, names] in leftOut" :key="why">
            <span class="muted">{{ why }}</span> {{ names.join('; ') }}
          </li>
        </ul>
      </details>
      <div v-if="rescorable" class="toolbar">
        <span class="muted">Rescore saved replies in</span>
        <RouterLink
          v-for="[id, name] in experiments"
          :key="id"
          class="link"
          :to="{ name: 'experiment-validity', params: { projectId, experimentId: id }, query }"
          >{{ name }}</RouterLink
        >
      </div>
    </AppCard>
  </template>
</template>

<style scoped>
.fields {
  --field-width: 140px;
}
</style>
