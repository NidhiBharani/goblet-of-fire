<script setup lang="ts">
import { runEventNames, type RunEvent } from '@goblet/api/experiment';
import { showMoment } from './show-moment';

/** What happened to an experiment while it ran, newest first. */
defineProps<{ events: RunEvent[] }>();
</script>

<template>
  <section class="card stack" aria-labelledby="event-log">
    <h2 id="event-log">Event log</h2>
    <p v-if="events.length === 0" class="muted">No events yet</p>
    <div v-else class="scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Event</th>
            <th scope="col">Detail</th>
            <th scope="col">By</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="{ id, at, type, detail, by } in events.toReversed()" :key="id">
            <td class="moment">{{ showMoment(at) }}</td>
            <th scope="row">{{ runEventNames[type] }}</th>
            <td>{{ detail }}</td>
            <td>{{ by ?? 'The platform' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.moment {
  white-space: nowrap;
}
</style>
