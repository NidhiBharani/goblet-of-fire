<script setup lang="ts">
import LoadingState from '../ui/LoadingState.vue';
import { experimentSchema } from '@goblet/api/experiment';
import { runEventsSchema } from '@goblet/api/run-event';
import { experimentProgressSchema } from '@goblet/api/experiment-options';
import AppCard from '../ui/AppCard.vue';
import ConfigName from '../ui/ConfigName.vue';
import ShareBar from '../ui/charts/ShareBar.vue';
import { configColour } from '../ui/config-colour';
import { computed, ref, watch } from 'vue';
import ErrorNote from '../ui/ErrorNote.vue';
import { holds, useSession } from '../access/session';
import { callApi, reasonOf } from '../api/call-api';
import { useAnswer } from '../api/use-answer';
import BudgetCard from './BudgetCard.vue';
import ConcurrentTrialsCard from './ConcurrentTrialsCard.vue';
import ExperimentHead from './ExperimentHead.vue';
import RunControls from './RunControls.vue';
import RunEventLog from './RunEventLog.vue';
import { showMoment } from './show-moment';

const props = defineProps<{ projectId: string; experimentId: string }>();
const session = useSession();
const address = () => `/projects/${props.projectId}/experiments/${props.experimentId}`;
const { data: experiment, failure, readAgain } = useAnswer(address, experimentSchema);
const {
  data: events,
  failure: noEvents,
  readAgain: readEventsAgain,
} = useAnswer(() => `${address()}/run-events`, runEventsSchema);

const {
  data: progress,
  failure: noProgress,
  readAgain: refreshProgress,
} = useAnswer(
  () => address() + '/progress',
  experimentProgressSchema,
  (p) => (p?.state === 'running' || p?.state === 'paused' ? 1000 : false),
);
watch(progress, async (next, previous) => {
  if (!next) return;
  if (next.state !== experiment.value?.state) await readAgain();
  if (previous) await readEventsAgain();
});
const budget = computed(() => {
  const p = progress.value;
  if (!p || p.state !== experiment.value?.state) return experiment.value?.budget;
  const used = p.cap?.unit === 'usd' ? p.spendUsd : p.spendTokens;
  return {
    cap: p.cap,
    tokens: p.spendTokens,
    costUsd: p.spendUsd,
    shareUsed: p.cap && used !== null ? used / p.cap.amount : null,
  };
});

const mayControl = computed(() => {
  const { state, owner } = experiment.value ?? {};
  return (
    (state === 'running' || state === 'paused') &&
    holds(session.value, 'experiment.control', props.projectId, owner?.id)
  );
});

const busy = ref(false);
const refusal = ref<string>();
/** Cancelling an experiment of many trials takes a while. */
const CONTROL_LIMIT_MS = 60_000;

async function control(method: 'POST' | 'PUT', name: string, body?: object): Promise<void> {
  busy.value = true;
  refusal.value = undefined;
  try {
    const path = `${address()}/${name}`;
    await callApi(method, path, { body, answer: experimentSchema, limitMs: CONTROL_LIMIT_MS });
  } catch (error) {
    refusal.value = reasonOf(error);
  }
  // Also when it was refused: the page may show a state that is no longer so.
  await Promise.all([readAgain(), readEventsAgain(), refreshProgress()]);
  busy.value = false;
}

const counts = computed(() => {
  const trials = progress.value?.counts ?? experiment.value?.lock?.trials;
  if (!trials) return [];
  return [
    { name: 'Finished', kind: 'finished', count: trials.finished },
    { name: 'Running', kind: 'running', count: trials.running },
    { name: 'Queued', kind: 'waiting', count: trials.waiting },
    { name: 'Not scored', kind: 'not-scored', count: trials.notScored },
    ...(trials.cancelled > 0
      ? [{ name: 'Cancelled', kind: 'cancelled', count: trials.cancelled }]
      : []),
  ];
});
</script>

<template>
  <ErrorNote v-if="refusal ?? failure ?? noEvents">{{ refusal ?? failure ?? noEvents }}</ErrorNote>
  <ErrorNote v-if="noProgress">{{ noProgress }}</ErrorNote>
  <LoadingState v-else-if="!experiment" />
  <template v-if="experiment">
    <ExperimentHead :project-id="projectId" :experiment="experiment">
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
    <p v-if="!experiment.lock" class="card">The run has not started.</p>
    <template v-else>
      <p v-if="experiment.pause?.reason === 'project_budget'" class="card">
        Paused because the monthly project budget is spent. An admin can raise it in
        <RouterLink
          v-if="holds(session, 'budget.manage')"
          class="link"
          :to="`/projects/${projectId}/settings`"
          >Project settings</RouterLink
        >
        <template v-else>Project settings</template>. Otherwise the run resumes next month.
      </p>
      <p v-else-if="experiment.pause" class="card">
        Paused by {{ experiment.pause.by ?? 'the platform' }}, {{ showMoment(experiment.pause.at)
        }}<template v-if="!experiment.pause.by">: {{ experiment.pause.reason }}</template
        >. No new trial starts. Trials that are going finish.
        <template v-if="experiment.pause.reason === 'proxy link not reachable'"
          >The experiment resumes automatically when the proxy link answers.</template
        >
        <template v-if="experiment.pause.reason === 'spending cap reached'"
          >Raise the spending cap to resume.</template
        >
      </p>
      <p v-if="experiment.state === 'cancelled'" class="card">
        The run was cancelled. Finished trials can still be read. There is no verdict.
      </p>
      <section class="card trials" aria-labelledby="trials">
        <h2 id="trials">Trials</h2>
        <dl>
          <div v-for="{ name, kind, count } in counts" :key="kind">
            <dt><i :class="kind" aria-hidden="true"></i>{{ name }}</dt>
            <dd>{{ count.toLocaleString('en') }}</dd>
          </div>
        </dl>
        <div class="bar" aria-hidden="true">
          <template v-for="{ kind, count } in counts" :key="kind">
            <i v-if="count > 0" :class="kind" :style="{ flexGrow: count }"></i>
          </template>
        </div>
      </section>
      <AppCard v-if="progress" title="Progress">
        <template #aside
          >{{ progress.counts.total }} trials
          <template v-if="progress.state === 'running' && progress.remainingMs !== null">
            · About {{ Math.ceil(progress.remainingMs / 60000) }} min remaining</template
          ></template
        >
        <div v-for="(run, place) in progress.runs" :key="run.configVersionId">
          <div class="split">
            <ConfigName :name="run.label" :place />
            <span>{{ run.finished }} of {{ run.total }}</span>
          </div>
          <ShareBar
            thin
            :share="run.total ? run.finished / run.total : 0"
            :colour="configColour(place)"
          />
        </div>
      </AppCard>
      <p v-if="experiment.state === 'running' || experiment.pause" class="card muted">
        Pass rates are hidden until all trials finish.
      </p>
      <div class="details">
        <RunEventLog v-if="events" :project-id="projectId" :events="events" />
        <div class="stack">
          <BudgetCard
            v-if="budget"
            :budget
            :may-control
            :busy
            @raise="control('PUT', 'spending-cap', $event)"
          />
          <ConcurrentTrialsCard
            v-if="mayControl && experiment.concurrentTrials !== null"
            :concurrent-trials="experiment.concurrentTrials"
            :busy="busy"
            @change="control('PUT', 'concurrent-trials', { concurrentTrials: $event })"
          />
        </div>
      </div>
    </template>
  </template>
</template>

<style scoped>
.details {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(310px, 1fr);
  align-items: start;
  gap: 14px;
}
@media (max-width: 1100px) {
  .details {
    grid-template-columns: minmax(0, 1fr);
  }
  .details > .stack {
    grid-row: 1;
  }
}
.trials {
  padding: 0;
}

h2 {
  padding: 12px 14px 0;
}

dl {
  display: grid;
  grid-auto-columns: minmax(0, 1fr);
  grid-auto-flow: column;
  margin: 0;
  border-bottom: 1px solid var(--border);
}

dl > div {
  padding: 11px 14px 12px;
}

dl > div + div {
  border-left: 1px solid var(--border);
}

dt {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--muted);
}

dt i {
  width: 9px;
  height: 9px;
  border-radius: 50%;
}

dd {
  margin: 2px 0 0;
  font-size: 22px;
  font-weight: 600;
  line-height: 1.25;
}

.bar {
  display: flex;
  gap: 2px;
  height: 8px;
  margin: 12px 14px;
}

.bar i {
  min-width: 4px;
  border-radius: 2px;
}

.finished {
  background: var(--accent);
}

.running {
  background: var(--warn-solid);
}

/* Outlined, as it stands beside those that wait. */
.cancelled {
  border: 1px solid var(--muted);
  background: var(--surface);
}

.waiting {
  background: var(--border-strong);
}

.not-scored {
  background: var(--bad-solid);
}

@media (max-width: 860px) {
  dl {
    grid-auto-flow: row;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  dl > div:nth-child(odd) {
    border-left: 0;
  }
}
</style>
