<script setup lang="ts">
import { runEventsSchema, type RunEvent } from '@goblet/api/run-event';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import ErrorNote from '../access/ErrorNote.vue';
import { useAnswer } from '../api/use-answer';
import StateBadge from '../StateBadge.vue';

/** The run events of an experiment, the newest first. */
const props = defineProps<{ projectId: string; experimentId: string }>();
const { data, failure } = useAnswer(
  () => `/projects/${props.projectId}/experiments/${props.experimentId}/events`,
  runEventsSchema,
);
const events = computed(() => data.value?.toReversed());

const kinds = {
  started: { tone: 'neutral', label: 'Started' },
  rate_limited: { tone: 'warn', label: 'Rate limited' },
  retried: { tone: 'neutral', label: 'Retried' },
  not_scored: { tone: 'bad', label: 'Not scored' },
  completed: { tone: 'good', label: 'Completed' },
} as const satisfies Record<RunEvent['type'], object>;

const time = (at: string) =>
  new Date(at).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

function describeWait({ trials, waitedMs, model }: Extract<RunEvent, { type: 'rate_limited' }>) {
  const seconds = Math.ceil(waitedMs / 1000).toLocaleString('en');
  return `${trials.toLocaleString('en')} ${trials === 1 ? 'trial' : 'trials'} waited ${seconds} s for ${model}`;
}
</script>

<template>
  <section class="card scroll" aria-labelledby="event-log">
    <h2 id="event-log">Event log</h2>
    <ErrorNote v-if="failure">{{ failure }}</ErrorNote>
    <table v-if="events">
      <thead>
        <tr>
          <th scope="col">Time</th>
          <th scope="col">Event</th>
          <th scope="col">Detail</th>
        </tr>
      </thead>
      <tbody>
        <!-- Two events can have the same time, and new ones come at the top. -->
        <tr v-for="(event, index) in events" :key="events.length - index">
          <th scope="row" class="mono muted">
            <time :datetime="event.at">{{ time(event.at) }}</time>
          </th>
          <td>
            <StateBadge :tone="kinds[event.type].tone">{{ kinds[event.type].label }}</StateBadge>
          </td>
          <td>
            <template v-if="event.type === 'rate_limited'">{{ describeWait(event) }}</template>
            <template v-else-if="'trial' in event">
              <RouterLink class="link" :to="`/projects/${projectId}/trials/${event.trial.id}`"
                >{{ event.trial.configName }}, {{ event.trial.taskName }}</RouterLink
              >. {{ event.reason }}
            </template>
          </td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<style scoped>
h2 {
  margin-bottom: 10px;
}

table {
  min-width: 560px;
}

th:first-child {
  width: 130px;
  white-space: nowrap;
}

th:nth-child(2) {
  width: 130px;
}
</style>
