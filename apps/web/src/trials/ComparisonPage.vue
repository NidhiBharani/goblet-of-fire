<script setup lang="ts">
import { trialComparisonSchema } from '@goblet/api/insight';
import { parseTraceEvent } from '@goblet/contracts';
import { computed } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { useAnswer } from '../api/use-answer';
import AddToReport from '../reports/AddToReport.vue';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import EmptyState from '../ui/EmptyState.vue';
import ErrorNote from '../ui/ErrorNote.vue';
import LoadingState from '../ui/LoadingState.vue';
import PageHead from '../ui/PageHead.vue';
import StateBadge from '../ui/StateBadge.vue';
import ComparedOutputs from './ComparedOutputs.vue';
import ComparedTrial from './ComparedTrial.vue';
import { useParts } from './in-parts';
import { showOffset } from './trace-figures';
import TraceRow from './TraceRow.vue';

/** Two trials of one task from different configs, lined up by step. Which two is in the address. */
const props = defineProps<{ projectId: string }>();
const route = useRoute();
const root = computed(() => '/projects/' + props.projectId);
const sides = ['left', 'right'] as const;
const chosen = computed(() => sides.every((side) => typeof route.query[side] === 'string'));
const address = computed(() => {
  const params = new URLSearchParams();
  for (const side of sides) params.set(side, String(route.query[side]));
  return root.value + '/trial-comparison?' + params.toString();
});
const { data: pair, failure, retry } = useAnswer(() => address.value, trialComparisonSchema);

const steps = computed(() => {
  const both = pair.value;
  if (!both) return [];
  const starts = sides.map((side) =>
    (both[side].attempts.at(-1)?.trace ?? []).reduce(
      (first, event) => Math.min(first, Date.parse(parseTraceEvent(event).time)),
      Infinity,
    ),
  );
  return both.steps.map((step) => ({
    ...step,
    first:
      both.firstDifference?.session === step.session && both.firstDifference.step === step.step,
    // What comes before the first model call is the start of the session.
    name:
      step.step === 0
        ? `Session ${String(step.session)} starts`
        : `Session ${String(step.session)}, step ${String(step.step)}`,
    events: sides.map((side, i) =>
      step[side].map((raw) => {
        const event = parseTraceEvent(raw);
        return { event, offset: showOffset(Date.parse(event.time) - (starts[i] ?? 0)) };
      }),
    ),
  }));
});
/** The experiment of both trials: a report holds trials of its own experiment only. */
const oneExperiment = computed(() => {
  const [left, right] = sides.map((side) => pair.value?.[side].run?.experiment.id);
  return left === right ? left : undefined;
});
const PART = 20;
const { added, complete } = useParts(() => Math.ceil(steps.value.length / PART));
const first = computed(() => steps.value.find((step) => step.first));
const names = computed((): [string, string] => {
  const name = (side: 'left' | 'right') =>
    pair.value ? `${pair.value[side].config.name}, trial ${String(pair.value[side].index)}` : '';
  return [name('left'), name('right')];
});
function goToFirst() {
  document.getElementById('first-difference')?.scrollIntoView({ block: 'center' });
}
</script>

<template>
  <PageHead title="Trial comparison">
    <template #breadcrumb
      ><RouterLink :to="root + '/experiments'">Experiments</RouterLink>
      <template v-if="pair?.left.run">
        /
        <RouterLink
          :to="{
            name: 'experiment-results',
            params: { projectId, experimentId: pair.left.run.experiment.id },
            query: {
              ...route.query,
              left: undefined,
              right: undefined,
              task: pair.left.task.versionId,
              config: route.query.config ?? pair.right.config.versionId,
            },
          }"
          >{{ pair.left.run.experiment.name }}</RouterLink
        >
        / {{ pair.left.task.name }}</template
      ></template
    >
    <span v-if="pair" class="muted">
      <template v-if="first"
        >The trials first differ at
        <button class="link" type="button" :disabled="!complete" @click="goToFirst">
          {{
            first.step === 0
              ? `the start of session ${String(first.session)}`
              : first.name.toLowerCase()
          }}</button>.</template
      ><template v-else>No difference in what the agents did.</template>
    </span>
    <template v-if="oneExperiment && pair" #actions
      ><AddToReport
        :project-id
        :experiment-id="oneExperiment"
        :trial-ids="[pair.left.id, pair.right.id]"
    /></template>
  </PageHead>
  <EmptyState v-if="!chosen" title="No trials chosen">
    Open a task difference on an experiment’s results and choose Compare trials.
  </EmptyState>
  <ErrorNote v-else-if="failure" what="Trials" :retry>{{ failure }}</ErrorNote>
  <LoadingState v-else-if="!pair" />
  <template v-else>
    <AppCard title="Steps" flush>
      <DataTable fixed class="steps" :aria-busy="!complete">
        <thead>
          <tr>
            <th scope="col" class="step"><span class="hidden-text">Step</span></th>
            <th v-for="side in sides" :key="side" scope="col">
              <ComparedTrial
                v-if="pair[side].run"
                :project-id
                :experiment-id="pair[side].run.experiment.id"
                :trial="pair[side]"
                :side
              />
              <template v-else>{{ pair[side].config.name }}</template>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="step in steps.slice(0, added * PART)"
            :id="step.first ? 'first-difference' : undefined"
            :key="step.name"
            :class="{ first: step.first }"
          >
            <th scope="row">
              {{ step.name }}
              <p v-if="step.first"><StateBadge tone="warn">First difference</StateBadge></p>
              <p v-else class="muted">{{ step.same ? 'Same' : 'Different' }}</p>
            </th>
            <td v-for="(events, i) in step.events" :key="i">
              <b class="side">{{ names[i] }}</b>
              <ol v-if="events.length">
                <TraceRow
                  v-for="({ event, offset }, index) in events"
                  :key="index"
                  :event
                  :offset
                  narrow
                />
              </ol>
              <span v-else class="muted">No such step</span>
            </td>
          </tr>
        </tbody>
      </DataTable>
    </AppCard>
    <ComparedOutputs :pair :names />
  </template>
</template>

<style scoped>
.step {
  width: 170px;
}

th,
td {
  vertical-align: top;
}

thead th {
  padding: 10px 14px;
  color: var(--text);
  background: var(--quiet);
}

tbody :is(th, td) {
  padding: 10px 14px;
}

tbody td {
  padding-top: 2px;
  padding-bottom: 2px;
}

th + th,
td {
  border-left: 1px solid var(--border);
}

.first {
  background: var(--warn-surface);
}

th p {
  margin-top: 2px;
}

ol {
  margin: 0;
  padding: 0;
  list-style: none;
}

td > .muted {
  display: block;
  padding: 8px 0;
}

.side {
  display: none;
}
@media (max-width: 860px) {
  .steps :deep(table),
  thead,
  tbody,
  tr,
  th,
  td {
    display: block;
    width: 100%;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .step {
    display: none;
  }
  .side {
    display: block;
    padding: 6px 0;
  }
  th + th,
  td {
    border-left: 0;
  }
  td + td {
    border-top: 1px solid var(--border);
  }
}
</style>
