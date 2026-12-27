<script setup lang="ts">
import { attemptReason } from '../ui/words';
import { useProject } from '../access/session';
import { sayCap } from '@goblet/api/plan-settings';
import { runEventNames, type RunEvent } from '@goblet/api/run-event';
import { computed, ref } from 'vue';
import { RouterLink } from 'vue-router';
import AppCard from '../ui/AppCard.vue';
import DataTable from '../ui/DataTable.vue';
import StateBadge from '../ui/StateBadge.vue';
import { sayPauseReason } from './pause-words';
import { showDayAndTime, showMoment } from './show-moment';

const project = useProject();

/** What happened to an experiment while it ran, the newest first. */
const props = defineProps<{ projectId: string; events: RunEvent[] }>();

/** A long run has hundreds. The newest are what a person looks for while it goes on. */
const NEWEST = 30;
const all = ref(false);
const shown = computed(() => {
  const newestFirst = props.events.toReversed();
  return all.value ? newestFirst : newestFirst.slice(0, NEWEST);
});

const looks = {
  started: { tone: 'neutral', sign: 'live' },
  rate_limited: { tone: 'warn' },
  retried: { tone: 'neutral', sign: 'over' },
  not_scored: { tone: 'bad' },
  paused: { tone: 'warn', sign: 'waiting' },
  resumed: { tone: 'neutral', sign: 'live' },
  concurrent_trials_changed: { tone: 'neutral', sign: 'over' },
  spending_cap_changed: { tone: 'neutral', sign: 'over' },
  completed: { tone: 'good' },
  cancelled: { tone: 'bad' },
} as const satisfies Record<RunEvent['type'], object>;

const seconds = (ms: number) => {
  const all = Math.ceil(ms / 1000);
  if (all < 60) return `${String(all)} s`;
  const rest = all % 60;
  return `${Math.floor(all / 60).toLocaleString('en')} min${rest > 0 ? ` ${String(rest)} s` : ''}`;
};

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
      return event.by === null ? capitalised(sayPauseReason(event.reason)) : '';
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
      return attemptReason(event.reason ?? '');
    case 'started':
    case 'completed':
    case 'cancelled':
      return '';
  }
}

const whoDid = (event: RunEvent) => ('by' in event && event.by !== null ? event.by : undefined);
</script>

<template>
  <AppCard title="Event log">
    <DataTable class="events" :max-rows="10">
      <thead>
        <tr>
          <th scope="col">Time</th>
          <th scope="col">Event</th>
          <th scope="col">Detail</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="event in shown" :key="event.id">
          <th scope="row" class="mono muted">
            <span v-if="project?.demo">Demo · </span>
            <time :datetime="event.at" :title="showMoment(event.at)">{{
              showDayAndTime(event.at)
            }}</time>
          </th>
          <td class="event">
            <StateBadge v-bind="looks[event.type]">{{ runEventNames[event.type] }}</StateBadge>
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
    <button v-if="!all && events.length > NEWEST" class="link" type="button" @click="all = true">
      Show all {{ events.length.toLocaleString('en') }} events
    </button>
  </AppCard>
</template>

<style scoped>
/* A detail names a trial and gives a reason, in two lines at most beside a budget. */
.events {
  --lines: 2;
}

th:first-child,
.event {
  white-space: nowrap;
}

/* The time and the event are as wide as they need, and the detail has the rest. */
@media (min-width: 861px) {
  th:first-child,
  .event {
    width: 1px;
  }
}

/* On a phone the detail stands under its event. */
@media (max-width: 860px) {
  .events :deep(table),
  tbody {
    display: block;
  }

  thead {
    display: none;
  }

  tbody > tr {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    padding: 7px 10px;
  }

  .events tbody > tr > * {
    padding: 0 10px 0 0;
  }

  /* The row has the edge that a table gives its first cell. */
  .events tbody > tr > :first-child {
    padding-left: 0;
  }

  .events tbody > tr > :last-child {
    grid-column: 1 / -1;
    padding: 0;
  }
}
</style>
