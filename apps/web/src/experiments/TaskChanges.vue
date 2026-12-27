<script setup lang="ts">
import ReviewLabel from '../reviews/ReviewLabel.vue';
import TrialsLink from './TrialsLink.vue';
import { taskResultsSchema, type TaskResults } from '@goblet/api/results';
import type { ComparisonOutcome, TaskDifference, TaskLeftOut } from '@goblet/contracts';
import { computed } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import { trialResults } from '../trials/trial-results';
import DataTable from '../ui/DataTable.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import { showPercent, showPoints } from './verdict-words';

const props = defineProps<{
  address: string;
  projectId: string;
  baseline: string;
  outcome: ComparisonOutcome;
  nameOf: (id: string) => string;
  leavesOut: boolean;
}>();
const route = useRoute();
const router = useRouter();
const { data, failure } = useAnswer(() => props.address + '/results/tasks', taskResultsSchema);
const evidence = computed(() => new Map(data.value?.map((task) => [task.taskVersionId, task])));
const sides = computed(() => [props.baseline, props.outcome.config]);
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
const position = (rate: number) => String(rate * 100) + '%';
</script>

<template>
  <section class="card stack" aria-label="Main tasks">
    <h2>Main tasks</h2>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <LoadingState v-else-if="!data" />
    <DataTable v-else :min-width="680">
      <thead>
        <tr>
          <th scope="col">Task</th>
          <th v-for="id in sides" :key="id" scope="col">{{ nameOf(id) }}</th>
          <th scope="col">Points</th>
          <th scope="col">
            <span class="scale"><span>0%</span><span>50%</span><span>100%</span></span>
          </th>
        </tr>
      </thead>
      <tbody>
        <template v-for="main in [true, false]" :key="String(main)">
          <tr v-if="!main && others.length" class="summary">
            <th scope="row">
              <button
                class="link"
                :aria-expanded="expanded"
                @click="
                  router.replace({
                    query: {
                      ...route.query,
                      others: expanded ? undefined : 'show',
                      task: undefined,
                    },
                  })
                "
              >
                Other tasks ({{ others.length }})
              </button>
            </th>
            <template v-if="summary"
              ><td>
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
              <td>
                <TrialsLink :filters="{ main: 'false', pair }">{{
                  showPoints(100 * summary.difference)
                }}</TrialsLink>
              </td>
              <td>
                <TrialsLink :filters="{ main: 'false', pair }"
                  >{{ summary.tasks }} compared</TrialsLink
                >
              </td></template
            >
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
                  :aria-expanded="route.query.task === row.id"
                  @click="toggleTask(row.id)"
                >
                  {{ row.name }}
                </button>
                <ReviewLabel
                  v-if="row.review"
                  :review="row.review"
                  :project-id="projectId"
                /><template v-for="side in row.configs" :key="side.configVersionId">
                  <p v-if="side.notScored">
                    {{ nameOf(side.configVersionId) }} ·
                    <TrialsLink
                      :filters="{ task: row.id, config: side.configVersionId, only: 'faults' }"
                      >{{ side.notScored }}</TrialsLink
                    >
                    {{ reasons(side) }}
                  </p>
                  <p v-if="leavesOut && side.awaitingDiagnosis">
                    {{ nameOf(side.configVersionId) }} ·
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
                  <TrialsLink :filters="{ task: row.id, config: sides[i], 'counts-as': 'scored' }"
                    >{{ showPercent(rate.pass_rate) }}
                    <span class="muted">({{ rate.passed }} of {{ rate.scored }})</span></TrialsLink
                  >
                </td>
                <td>
                  <b
                    ><TrialsLink :filters="{ task: row.id, pair, 'counts-as': 'scored' }">{{
                      showPoints(100 * row.change.difference)
                    }}</TrialsLink></b
                  >
                </td>
                <td>
                  <div
                    class="track"
                    aria-hidden="true"
                    :class="{ lower: row.change.difference < 0 }"
                  >
                    <i
                      class="line"
                      :style="{
                        left: position(
                          Math.min(row.change.baseline.pass_rate, row.change.config.pass_rate),
                        ),
                        width: position(Math.abs(row.change.difference)),
                      }"
                    ></i>
                    <i
                      class="baseline"
                      :style="{ left: position(row.change.baseline.pass_rate) }"
                    ></i>
                    <i
                      class="compared"
                      :style="{ left: position(row.change.config.pass_rate) }"
                    ></i>
                  </div>
                </td>
              </template>
              <template v-else>
                <td v-for="(count, i) in row.counts" :key="i">
                  <TrialsLink :filters="{ task: row.id, config: sides[i] }"
                    >{{ count.scored }} of
                    {{ 'trials' in count ? count.trials : 0 }} scored</TrialsLink
                  >
                </td>
                <td colspan="2">
                  Left out because half or fewer of the trials were scored in at least one config.
                </td>
              </template>
            </tr>
            <tr v-if="route.query.task === row.id">
              <td colspan="5" class="detail">
                <table :aria-label="'Trials of ' + row.name">
                  <thead>
                    <tr>
                      <th>Config</th>
                      <th>Trial</th>
                      <th>Run order</th>
                      <th>Trial result</th>
                      <th>Attempts</th>
                    </tr>
                  </thead>
                  <tbody v-for="side in row.configs" :key="side.configVersionId">
                    <tr v-for="trial in side.trials" :key="trial.id">
                      <th scope="row">{{ nameOf(side.configVersionId) }}</th>
                      <td>
                        <RouterLink
                          class="link"
                          :to="{
                            name: 'trial',
                            params: { projectId, trialId: trial.id },
                            query: route.query,
                          }"
                          >Trial {{ trial.index }}</RouterLink
                        >
                      </td>
                      <td>{{ trial.place }}</td>
                      <td>
                        {{ trialResults[trial.result].label }}
                        <span v-if="leavesOut && trial.result === 'failed_awaiting_diagnosis'"
                          >(left out)</span
                        >
                      </td>
                      <td>
                        <p v-for="a in trial.attempts" :key="a.number">
                          {{ a.number }} ·
                          {{ a.ending ? trialResults[a.ending].label : 'No result' }} {{ a.reason }}
                        </p>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </td>
            </tr>
          </template>
        </template>
      </tbody></DataTable
    >
  </section>
</template>
<style scoped>
button {
  border: 0;
  background: none;
  cursor: pointer;
  padding: 0;
  text-align: left;
}
.detail,
.summary {
  background: var(--quiet);
}
.scale {
  display: flex;
  justify-content: space-between;
  min-width: 135px;
}
.track {
  position: relative;
  margin: 0 6px;
  height: 2px;
  background: var(--track);
  color: var(--good);
}
.lower {
  color: var(--bad);
}
.track i {
  position: absolute;
  top: 50%;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  background: currentColor;
  width: 9px;
  height: 9px;
}
.track .line {
  height: 4px;
  opacity: 0.45;
  border-radius: 2px;
  transform: translateY(-50%);
}
.track .baseline {
  background: var(--surface);
  border: 2px solid var(--muted);
  width: 13px;
  height: 13px;
}
</style>
