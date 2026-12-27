<script setup lang="ts">
import { experimentSchema, experimentTrialsSchema } from '@goblet/api/experiment';
import { runEventsSchema } from '@goblet/api/run-event';
import { computed, watch } from 'vue';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import AppNote from '../ui/AppNote.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import FigureStrip from '../ui/FigureStrip.vue';
import LoadingState from '../ui/LoadingState.vue';
import PartsBar from '../ui/charts/PartsBar.vue';
import BudgetCard from './BudgetCard.vue';
import ExperimentHead from './ExperimentHead.vue';
import RunControls from './RunControls.vue';
import RunEventLog from './RunEventLog.vue';
import RunProgress from './RunProgress.vue';
import { sayPauseReason } from './pause-words';
import { showMoment } from './show-moment';
import { showPercent } from './verdict-words';

const props = defineProps<{ projectId: string; experimentId: string }>();
const session = useSession();
const address = () => `/projects/${props.projectId}/experiments/${props.experimentId}`;

/** While trials can still end, the page follows them by itself. */
const FOLLOW_EVERY_MS = 4_000;
const isGoing = (state: string | undefined) => state === 'running' || state === 'paused';
const {
  data: experiment,
  failure,
  readAgain,
} = useAnswer(address, experimentSchema, (answer) =>
  isGoing(answer?.state) ? FOLLOW_EVERY_MS : false,
);
const follow = () => (isGoing(experiment.value?.state) ? FOLLOW_EVERY_MS : false);
const {
  data: events,
  failure: noEvents,
  readAgain: readEventsAgain,
} = useAnswer(() => `${address()}/run-events`, runEventsSchema, follow);
const {
  data: trials,
  failure: noTrials,
  readAgain: readTrialsAgain,
} = useAnswer(() => `${address()}/trials`, experimentTrialsSchema, follow);
const readDetailsAgain = () => Promise.all([readEventsAgain(), readTrialsAgain()]);
// What came with the end of the run may be newer than the last reading of it.
watch(
  () => experiment.value?.state,
  (state, before) => {
    if (isGoing(before) && !isGoing(state)) void readDetailsAgain();
  },
);

const mayControl = computed(() => {
  const { state, owner } = experiment.value ?? {};
  return isGoing(state) && holds(session.value, 'experiment.control', props.projectId, owner?.id);
});

const { busy, failure: refusal, run } = useAction();
/** Cancelling an experiment of many trials takes a while. */
const CONTROL_LIMIT_MS = 60_000;

function control(method: 'POST' | 'PUT', name: string, body?: object): Promise<void> {
  return run(async () => {
    try {
      const path = `${address()}/${name}`;
      await callApi(method, path, { body, answer: experimentSchema, limitMs: CONTROL_LIMIT_MS });
    } finally {
      // Also when it was refused: the page may show a state that is no longer so.
      await Promise.all([readAgain(), readDetailsAgain()]);
    }
  });
}

const parts = computed(() => {
  const counts = experiment.value?.lock?.trials;
  if (!counts) return [];
  const all = Object.values(counts).reduce((total, count) => total + count, 0);
  const share = counts.notScored > 0 ? ` (${showPercent(counts.notScored / all)})` : '';
  return [
    { name: 'Finished', count: counts.finished, colour: 'var(--accent)' },
    { name: 'Running', count: counts.running, colour: 'var(--warn-solid)' },
    { name: 'Waiting', count: counts.waiting, colour: 'var(--border-strong)' },
    { name: `Not scored${share}`, count: counts.notScored, colour: 'var(--bad-solid)' },
    ...(counts.cancelled > 0
      ? [{ name: 'Cancelled', count: counts.cancelled, colour: 'var(--neutral-solid)' }]
      : []),
  ];
});
const figures = computed(() =>
  parts.value.map(({ name, count, colour }) => ({
    name,
    value: count.toLocaleString('en'),
    colour,
  })),
);
const problem = computed(() => refusal.value ?? failure.value ?? noEvents.value ?? noTrials.value);
</script>

<template>
  <ErrorNote v-if="problem">{{ problem }}</ErrorNote>
  <LoadingState v-else-if="!experiment" />
  <template v-if="experiment">
    <ExperimentHead :project-id="projectId" :experiment="experiment">
      <template v-if="mayControl" #actions>
        <RunControls
          :at-cap="experiment.pause?.reason === 'spending cap reached'"
          :state="experiment.state"
          :busy="busy"
          @control="control('POST', $event)"
        />
      </template>
    </ExperimentHead>
    <AppNote v-if="!experiment.lock">The run has not started.</AppNote>
    <template v-else>
      <AppNote v-if="experiment.pause" tone="warn">
        Paused by {{ experiment.pause.by ?? 'the platform' }}, {{ showMoment(experiment.pause.at)
        }}<template v-if="!experiment.pause.by"
          >: {{ sayPauseReason(experiment.pause.reason) }}</template
        >. No new trial starts. Trials that are going finish.
        <template v-if="experiment.pause.reason === 'proxy link not reachable'"
          >The experiment resumes automatically when the proxy link answers.</template
        >
        <template v-if="experiment.pause.reason === 'spending cap reached'"
          >Raise the spending cap to resume.</template
        >
      </AppNote>
      <AppNote v-if="experiment.state === 'cancelled'">
        The run was cancelled. Finished trials can still be read. There is no verdict.
      </AppNote>
      <FigureStrip :figures="figures" aria-label="Trials"><PartsBar :parts="parts" /></FigureStrip>
      <RunProgress v-if="trials?.length" :plan="experiment.plan" :trials="trials" />
      <AppNote v-if="experiment.state === 'running' || experiment.pause" locked>
        Pass rates are hidden until all trials finish.
      </AppNote>
      <div class="columns">
        <RunEventLog v-if="events" :project-id="projectId" :events="events" />
        <LoadingState v-else />
        <BudgetCard
          v-if="experiment.budget"
          :budget="experiment.budget"
          :concurrent-trials="experiment.concurrentTrials"
          :may-control
          :busy
          @raise="control('PUT', 'spending-cap', $event)"
          @concurrent="control('PUT', 'concurrent-trials', { concurrentTrials: $event })"
        />
      </div>
    </template>
  </template>
</template>
