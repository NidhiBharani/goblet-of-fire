<script setup lang="ts">
import { experimentSchema, experimentTrialsSchema } from '@goblet/api/experiment';
import { experimentProgressSchema, type ExperimentProgress } from '@goblet/api/experiment-options';
import { runEventsSchema } from '@goblet/api/run-event';
import { computed, ref, watch } from 'vue';
import { holds, useSession } from '../access/session';
import { callApi } from '../api/call-api';
import { useAction } from '../api/use-action';
import { useAnswer } from '../api/use-answer';
import { useChanges } from '../api/use-changes';
import AppNote from '../ui/AppNote.vue';
import ExperimentFailure from './ExperimentFailure.vue';
import FigureStrip from '../ui/FigureStrip.vue';
import LoadingState from '../ui/LoadingState.vue';
import { counted } from '../ui/words';
import PartsBar from '../ui/charts/PartsBar.vue';
import BudgetCard from './BudgetCard.vue';
import ExperimentHead from './ExperimentHead.vue';
import RunControls from './RunControls.vue';
import RunEventLog from './RunEventLog.vue';
import RunProgress from './RunProgress.vue';
import { sayMinutes } from './estimate-words';
import { sayPauseReason } from './pause-words';
import { showMoment } from './show-moment';
import { showPercent } from './verdict-words';

const props = defineProps<{ projectId: string; experimentId: string }>();
const session = useSession();
const address = () => `/projects/${props.projectId}/experiments/${props.experimentId}`;

const isGoing = (state: string | undefined) => state === 'running' || state === 'paused';
const {
  data: experiment,
  failure,
  retry,
  refused,
  readAgain,
} = useAnswer(address, experimentSchema);
const {
  data: events,
  failure: noEvents,
  retry: retryEvents,
  readAgain: readEventsAgain,
} = useAnswer(() => `${address()}/run-events`, runEventsSchema);
const {
  data: trials,
  failure: noTrials,
  retry: retryTrials,
  readAgain: readTrialsAgain,
} = useAnswer(() => `${address()}/trials`, experimentTrialsSchema);
const readDetailsAgain = () => Promise.all([readEventsAgain(), readTrialsAgain()]);

/** While trials can still end, the stream says how the run stands. The rest is read when that changes. */
const progress = ref<ExperimentProgress>();
watch(address, () => (progress.value = undefined));
useChanges(
  () =>
    isGoing(experiment.value?.state) && !refused.value ? `${address()}/progress/stream` : undefined,
  readAgain,
  (data) => {
    progress.value = experimentProgressSchema.parse(data);
    return false;
  },
);
watch(
  () => progress.value?.state,
  (state) => {
    if (state && state !== experiment.value?.state) void readAgain();
  },
);
watch(
  () => JSON.stringify(progress.value?.counts),
  (counts) => {
    if (counts) void readTrialsAgain();
  },
);
watch(
  () => {
    const { state, counts, spendTokens, cap } = progress.value ?? {};
    return state && JSON.stringify([state, counts, spendTokens, cap]);
  },
  (now) => {
    if (now) void readEventsAgain();
  },
);
const live = computed(() =>
  progress.value?.state === experiment.value?.state ? progress.value : undefined,
);
const budget = computed(() => {
  const p = live.value;
  if (!p) return experiment.value?.budget;
  const used = p.cap?.unit === 'usd' ? p.spendUsd : p.spendTokens;
  return {
    cap: p.cap,
    tokens: p.spendTokens,
    costUsd: p.spendUsd,
    shareUsed: p.cap && used !== null ? used / p.cap.amount : null,
  };
});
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
  const counts = live.value?.counts ?? experiment.value?.lock?.trials;
  if (!counts) return [];
  const all =
    live.value?.counts.total ?? Object.values(counts).reduce((total, count) => total + count, 0);
  const share = counts.notScored > 0 ? ` (${showPercent(counts.notScored / all)})` : '';
  return [
    { name: 'Finished', count: counts.finished, colour: 'var(--accent)' },
    { name: 'Running', count: counts.running, colour: 'var(--warn-solid)' },
    { name: 'Queued', count: counts.waiting, colour: 'var(--border-strong)' },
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
/** How far the run is, beside its state. */
const standing = computed(() => {
  const now = live.value;
  if (!now) return undefined;
  const { total, waiting, running } = now.counts;
  const ended = `${(total - waiting - running).toLocaleString('en')} of ${counted(total, 'trial')} ended`;
  return now.state === 'running' && now.remainingMs
    ? `${ended}. About ${sayMinutes(now.remainingMs)} remaining`
    : ended;
});
const problem = computed(() => refusal.value ?? failure.value ?? noEvents.value ?? noTrials.value);
</script>

<template>
  <ExperimentFailure
    v-if="problem"
    :project-id
    :experiment-id
    :read="!!experiment"
    :retry="[retry, retryEvents, retryTrials]"
    >{{ problem }}</ExperimentFailure
  >
  <LoadingState v-else-if="!experiment" />
  <template v-if="experiment">
    <ExperimentHead :project-id="projectId" :experiment="experiment">
      <span v-if="standing" class="muted">{{ standing }}</span>
      <template v-if="mayControl" #actions>
        <RunControls
          :at-cap="
            experiment.pause?.reason === 'spending cap reached' ||
            experiment.pause?.reason === 'project_budget'
          "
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
        >. No new trial starts.<template v-if="live?.counts.running">
          Running trials will finish.</template
        >
        <template v-if="experiment.pause.detail">{{ experiment.pause.detail }}</template>
        <template v-if="experiment.pause.reason === 'proxy link not reachable'"
          >The experiment resumes automatically when the proxy link answers.</template
        >
        <template v-if="experiment.pause.reason === 'spending cap reached'"
          >Raise the spending cap to resume.</template
        >
        <template v-if="experiment.pause.reason === 'project_budget'">
          An admin can raise the monthly budget in
          <RouterLink
            v-if="holds(session, 'budget.manage')"
            class="link"
            :to="`/projects/${projectId}/settings`"
            >Project settings</RouterLink
          >
          <template v-else>Project settings</template>. Otherwise the run resumes next month.
        </template>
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
          v-if="budget"
          :budget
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
