<script setup lang="ts">
import DataTable from '../ui/DataTable.vue';
import { sayCap } from '@goblet/api/plan-settings';
import { runEventNames, type RunEvent } from '@goblet/api/run-event';
import { RouterLink } from 'vue-router';
import StateBadge from '../ui/StateBadge.vue';
import { showMoment } from './show-moment';

/** What happened to an experiment while it ran, the newest first. */
defineProps<{ projectId: string; events: RunEvent[] }>();

const tones = {
  started: 'neutral',
  rate_limited: 'warn',
  retried: 'neutral',
  not_scored: 'bad',
  paused: 'warn',
  resumed: 'neutral',
  concurrent_trials_changed: 'neutral',
  spending_cap_changed: 'neutral',
  completed: 'good',
  cancelled: 'bad',
} as const satisfies Record<RunEvent['type'], string>;

const seconds = (ms: number) => `${Math.ceil(ms / 1000).toLocaleString('en')} s`;

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The detail in words, without who did it. */
function describe(event: RunEvent): string {
  switch (event.type) {
    case 'rate_limited': {
      const { trials, waitedMs, model } = event;
      const waiting = `${trials.toLocaleString('en')} ${trials === 1 ? 'trial' : 'trials'}`;
      return `${waiting} waited ${seconds(waitedMs)} for ${model}`;
    }
    case 'paused':
      return event.by === null ? capitalised(event.reason) : '';
    case 'resumed':
      return event.proxyLinkAwayMs === null
        ? ''
        : `Proxy link away for ${seconds(event.proxyLinkAwayMs)}`;
    case 'concurrent_trials_changed':
      return `From ${String(event.from)} to ${String(event.to)}`;
    case 'spending_cap_changed':
      return `From ${event.from ? sayCap(event.from) : 'none'} to ${sayCap(event.to)}`;
    case 'retried':
    case 'not_scored':
      return event.reason ?? '';
    case 'started':
    case 'completed':
    case 'cancelled':
      return '';
  }
}

const whoDid = (event: RunEvent) => ('by' in event && event.by !== null ? event.by : undefined);
</script>

<template>
  <section class="card" aria-labelledby="event-log">
    <h2 id="event-log">Event log</h2>
    <DataTable :min-width="560">
      <thead>
        <tr>
          <th scope="col">Time</th>
          <th scope="col">Event</th>
          <th scope="col">Detail</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="event in events.toReversed()" :key="event.id">
          <th scope="row" class="mono muted">
            <time :datetime="event.at">{{ showMoment(event.at) }}</time>
          </th>
          <td>
            <StateBadge :tone="tones[event.type]">{{ runEventNames[event.type] }}</StateBadge>
          </td>
          <td>
            <template v-if="'trial' in event">
              <RouterLink class="link" :to="`/projects/${projectId}/trials/${event.trial.id}`"
                >{{ event.trial.configName }}, {{ event.trial.taskName }}</RouterLink
              >.
            </template>
            {{ describe(event) }}
            <span v-if="whoDid(event)" class="muted">By {{ whoDid(event) }}</span>
          </td>
        </tr>
      </tbody>
    </DataTable>
  </section>
</template>

<style scoped>
h2 {
  margin-bottom: 10px;
}

th:first-child {
  width: 150px;
  white-space: nowrap;
}

th:nth-child(2) {
  width: 200px;
}
</style>
