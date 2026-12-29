<script setup lang="ts">
import { counted } from '../ui/words';
import TableDetails from '../ui/TableDetails.vue';
import { trialPairSchema } from '@goblet/api/insight';
import { taskResultsSchema, type TaskResults } from '@goblet/api/results';
import type { ComparisonOutcome, TaskDifference, TaskLeftOut } from '@goblet/contracts';
import { ChevronDown, ChevronRight } from '@lucide/vue';
import { computed } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { useProject } from '../access/session';
import { callApi } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import { useAction } from '../api/use-action';
import ReviewLabel from '../reviews/ReviewLabel.vue';
import { trialResults } from '../trials/trial-results';
import AppCard from '../ui/AppCard.vue';
import ConfigName from '../ui/ConfigName.vue';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import StateBadge from '../ui/StateBadge.vue';
import PairPlot from '../ui/charts/PairPlot.vue';
import PassPips from '../ui/charts/PassPips.vue';
import { configColour } from '../ui/config-colour';
import type { PlanLabels } from './plan-labels';
import type { Matrix } from '@goblet/api/matrix';
import TaskMatrix from './TaskMatrix.vue';
import TaskFigures from './TaskFigures.vue';
import TrialsLink from './TrialsLink.vue';
import { showPercent, showPoints } from './verdict-words';

const props = defineProps<{
  address: string;
  projectId: string;
  outcome: ComparisonOutcome;
  labels: PlanLabels;
  leavesOut: boolean;
  exploratory?: boolean;
  matrix?: Matrix | undefined;
}>();
const route = useRoute();
const project = useProject();
const router = useRouter();
const { data, failure, retry } = useAnswer(
  () => props.address + '/results/tasks',
  taskResultsSchema,
);
const { busy, run, failure: pairError } = useAction();
/** Opens one trial of each config side by side. The API picks two that ended differently, if any did. */
function compare(task: string) {
  return run(async () => {
    const { reference, config } = props.outcome;
    const query = new URLSearchParams({ referenceId: reference, configVersionId: config });
    const path = props.address + '/tasks/' + task + '/trial-pair?' + query.toString();
    const pair = await callApi('GET', path, { answer: trialPairSchema });
    if (
      route.query.task === task &&
      props.outcome.reference === reference &&
      props.outcome.config === config
    )
      await router.push({
        name: 'trial-comparison',
        params: { projectId: props.projectId },
        query: { ...route.query, ...pair },
      });
  });
}
const evidence = computed(() => new Map(data.value?.map((task) => [task.taskVersionId, task])));
const baseline = computed(() => props.outcome.reference);
const sides = computed(() => [baseline.value, props.outcome.config]);
type Evidence = TaskResults[number]['configs'][number];

function reasons(side: Evidence) {
  const reasons = new Set(
    side.trials
      .filter((t) => t.result.startsWith('not_scored_'))
      .map((t) => trialResults[t.result].label),
  );
  return [...reasons].join(', ');
}

// Keep the grading service's order, including its order for ties.
const rows = computed(() => {
  const tasks: (TaskDifference | TaskLeftOut)[] = [
    ...props.outcome.tasks,
    ...props.outcome.left_out,
  ];
  return tasks.map((row) => {
    const task = evidence.value.get(row.task);
    const configs = sides.value.flatMap(
      (id) => task?.configs.filter((c) => c.configVersionId === id) ?? [],
    );
    return {
      id: row.task,
      review: task?.review,
      name: task?.name ?? row.task,
      main: row.main,
      configs,
      evidence: props.exploratory ? configs : (task?.configs ?? []),
      change: 'difference' in row ? row : undefined,
      counts: [row.baseline, row.config],
    };
  });
});
const others = computed(() => rows.value.filter((row) => !row.main));
const expanded = computed(
  () => route.query.others === 'show' || others.value.some((row) => row.id === route.query.task),
);
const pair = computed(() => sides.value.join(','));
const summary = computed(() => props.outcome.other_tasks);
function toggleTask(id: string) {
  void router.replace({
    query: { ...route.query, task: route.query.task === id ? undefined : id },
  });
}
function toggleOthers() {
  void router.replace({
    query: { ...route.query, others: expanded.value ? undefined : 'show', task: undefined },
  });
}
const direction = (difference: number) =>
  difference > 0 ? 'good' : difference < 0 ? 'bad' : undefined;
const colourOf = (id: string) => configColour(props.labels.place(id));
</script>

<template>
  <TaskMatrix
    v-if="matrix && data"
    :matrix
    :tasks="data"
    :project-id
    :address
    :labels
    :leaves-out
  />
  <AppCard title="Main tasks">
    <template #aside>
      <span class="key"
        ><i :style="{ borderColor: colourOf(baseline) }"></i>{{ labels.name(baseline) }}</span
      >
      <span class="key"><i class="lower"></i>Lower</span>
      <span class="key"><i class="higher"></i>Higher</span>
    </template>
    <ErrorNote v-if="failure" :retry>{{ failure }}</ErrorNote>
    <LoadingState v-else-if="!data" />
    <DataTable v-else :min-width="820" fixed>
      <thead>
        <tr>
          <th scope="col" class="task">Task</th>
          <th v-for="id in sides" :key="id" scope="col" class="rate">
            <ConfigName :name="labels.name(id)" :place="labels.place(id)" />
          </th>
          <th scope="col" class="points number">Points</th>
          <th scope="col" class="plot">
            <span class="scale"><span>0%</span><span>50%</span><span>100%</span></span>
          </th>
        </tr>
      </thead>
      <tbody>
        <template v-for="main in [true, false]" :key="String(main)">
          <tr v-if="!main && others.length" class="summary">
            <th scope="row">
              <button class="link" type="button" :aria-expanded="expanded" @click="toggleOthers">
                <component
                  :is="expanded ? ChevronDown : ChevronRight"
                  :size="14"
                  aria-hidden="true"
                />
                Other tasks ({{ others.length }})
              </button>
            </th>
            <template v-if="summary">
              <td>
                <TrialsLink :filters="{ main: 'false', config: baseline, 'counts-as': 'scored' }">{{
                  showPercent(summary.baseline_pass_rate)
                }}</TrialsLink>
              </td>
              <td>
                <TrialsLink
                  :filters="{ main: 'false', config: outcome.config, 'counts-as': 'scored' }"
                  >{{ showPercent(summary.config_pass_rate) }}</TrialsLink
                >
              </td>
              <td class="number" :class="direction(summary.difference)">
                <TrialsLink :filters="{ main: 'false', pair }">{{
                  showPoints(100 * summary.difference)
                }}</TrialsLink>
              </td>
              <td class="plot">
                <PairPlot
                  :baseline="summary.baseline_pass_rate"
                  :compared="summary.config_pass_rate"
                  :colour="colourOf(baseline)"
                />
              </td>
            </template>
            <td v-else colspan="4">All left out</td>
          </tr>
          <template
            v-for="row in rows.filter((r) => r.main === main && (main || expanded))"
            :key="row.id"
          >
            <tr>
              <th scope="row">
                <button
                  class="link"
                  type="button"
                  :aria-expanded="route.query.task === row.id"
                  @click="toggleTask(row.id)"
                >
                  <component
                    :is="route.query.task === row.id ? ChevronDown : ChevronRight"
                    :size="14"
                    aria-hidden="true"
                  />
                  <span>{{ project?.demo ? 'Demo · ' : '' }}{{ row.name }}</span>
                </button>
                <div v-if="row.review" class="muted note">
                  <ReviewLabel :review="row.review" :project-id="projectId" />
                </div>
                <template v-for="side in row.configs" :key="side.configVersionId">
                  <p v-if="side.notScored" class="muted note">
                    {{ labels.name(side.configVersionId) }} ·
                    <TrialsLink
                      :filters="{ task: row.id, config: side.configVersionId, only: 'faults' }"
                      >{{ side.notScored }}</TrialsLink
                    >
                    {{ reasons(side) }}
                  </p>
                  <p v-if="leavesOut && side.awaitingDiagnosis" class="muted note">
                    {{ labels.name(side.configVersionId) }} ·
                    <TrialsLink
                      :filters="{ task: row.id, config: side.configVersionId, only: 'awaiting' }"
                      >{{ side.awaitingDiagnosis }}</TrialsLink
                    >
                    awaiting diagnosis left out
                  </p>
                </template>
              </th>
              <template v-if="row.change">
                <td v-for="(rate, i) in [row.change.baseline, row.change.config]" :key="i">
                  <PassPips
                    :passed="rate.passed"
                    :scored="rate.scored"
                    :colour="colourOf(sides[i] ?? baseline)"
                  /><TrialsLink
                    :filters="{ task: row.id, config: sides[i], 'counts-as': 'scored' }"
                    >{{ showPercent(rate.pass_rate) }}</TrialsLink
                  >
                  <span class="muted count">{{ rate.passed }} of {{ rate.scored }}</span>
                </td>
                <td class="number" :class="direction(row.change.difference)">
                  <TrialsLink :filters="{ task: row.id, pair, 'counts-as': 'scored' }">{{
                    showPoints(100 * row.change.difference)
                  }}</TrialsLink>
                </td>
                <td class="plot">
                  <PairPlot
                    :baseline="row.change.baseline.pass_rate"
                    :compared="row.change.config.pass_rate"
                    :colour="colourOf(baseline)"
                  />
                </td>
              </template>
              <template v-else>
                <td v-for="(count, i) in row.counts" :key="i">
                  <TrialsLink :filters="{ task: row.id, config: sides[i] }"
                    >{{ count.scored }} of
                    {{ 'trials' in count ? count.trials : 0 }} scored</TrialsLink
                  >
                </td>
                <td colspan="2" class="muted">
                  Left out because half or fewer of the trials were scored in at least one config.
                </td>
              </template>
            </tr>
            <tr v-if="route.query.task === row.id">
              <td colspan="5" class="detail">
                <TaskFigures :name="row.name" :configs="row.evidence" :leaves-out :labels />
                <table :aria-label="'Trials of ' + row.name">
                  <thead>
                    <tr>
                      <th scope="col">Config</th>
                      <th scope="col">Trial</th>
                      <th scope="col" class="number">Run order</th>
                      <th scope="col">Trial result</th>
                      <th scope="col">Attempts</th>
                    </tr>
                  </thead>
                  <tbody v-for="side in row.evidence" :key="side.configVersionId">
                    <tr v-for="trial in side.trials" :key="trial.id">
                      <th scope="row">
                        <ConfigName
                          :name="labels.name(side.configVersionId)"
                          :place="labels.place(side.configVersionId)"
                        />
                      </th>
                      <td>
                        <RouterLink
                          class="link"
                          :to="{
                            name: 'trial',
                            params: { projectId, trialId: trial.id },
                            query: {
                              ...route.query,
                              config: exploratory ? route.query.config : outcome.config,
                            },
                          }"
                          >{{ project?.demo ? 'Demo · ' : '' }}Trial {{ trial.index }}</RouterLink
                        >
                      </td>
                      <td class="number">{{ trial.place }}</td>
                      <td>
                        <StateBadge :tone="trialResults[trial.result].tone">{{
                          trialResults[trial.result].label
                        }}</StateBadge>
                        <span v-if="leavesOut && trial.result === 'failed_awaiting_diagnosis'">
                          (left out)</span
                        >
                      </td>
                      <td>
                        <TableDetails
                          :fold="trial.attempts.length > 2"
                          :summary="counted(trial.attempts.length, 'attempt')"
                          ><p v-for="a in trial.attempts" :key="a.number">
                            {{ a.number }} ·
                            {{ a.ending ? trialResults[a.ending].label : 'No result' }}
                            <span v-if="a.reason" class="muted reason">{{ a.reason }}</span>
                          </p></TableDetails
                        >
                      </td>
                    </tr>
                  </tbody>
                </table>
                <div v-if="row.change && !project?.demo" class="stack compare">
                  <button class="button" type="button" :disabled="busy" @click="compare(row.id)">
                    Compare trials
                  </button>
                  <ErrorNote v-if="pairError">{{ pairError }}</ErrorNote>
                </div>
              </td>
            </tr>
          </template>
        </template>
      </tbody></DataTable
    >
  </AppCard>
</template>
<style scoped>
.key {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.key i {
  width: 10px;
  height: 10px;
  border: 2.5px solid;
  border-radius: 50%;
}

.key .lower {
  border-color: var(--bad-solid);
  background: var(--bad-solid);
}

.key .higher {
  border-color: var(--good-solid);
  background: var(--good-solid);
}

.task {
  width: 30%;
}

.rate {
  width: 16%;
}

.points {
  width: 8%;
}

.plot {
  padding-left: 28px;
}

.number {
  font-weight: 600;
}

thead .number,
.detail .number {
  font-weight: 500;
}

td.good {
  color: var(--good);
}

td.bad {
  color: var(--bad);
}

button.link {
  display: inline-flex;
  vertical-align: middle;
  align-items: flex-start;
  gap: 4px;
}

button svg {
  flex: none;
  margin-top: 2.5px;
}

.count,
.reason {
  margin-left: 4px;
}

.note {
  padding-left: 18px;
}

.detail,
.summary {
  background: var(--quiet);
}

.detail {
  padding: 10px 18px;
}

.compare {
  margin-top: 8px;
}

.scale {
  display: flex;
  justify-content: space-between;
}

@media (max-width: 860px) {
  button.link {
    min-height: 44px;
    align-items: center;
  }

  button svg {
    margin-top: 0;
  }
}
</style>
