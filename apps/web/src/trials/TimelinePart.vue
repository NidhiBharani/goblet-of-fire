<script setup lang="ts">
import type { TraceEvent } from '@goblet/contracts';
import { showOffset } from './trace-figures';
import { callIdOf } from './trace-names';
import TraceRow from './TraceRow.vue';

/** Some of the rows of a timeline: a component of its own, so that adding a part leaves the others be. */
defineProps<{
  trace: TraceEvent[];
  from: number;
  to: number;
  /** The step of each model call, by the position of its event from 1. */
  steps: Map<number, number>;
  callNumbers: Map<string | undefined, number>;
  /** When the trace began. */
  start: number;
  chat?: boolean;
}>();
</script>

<template>
  <ol :start="from + 1">
    <TraceRow
      v-for="(event, index) in trace.slice(from, to)"
      :key="index"
      :event="event"
      :step="steps.get(from + index + 1)"
      :chat="chat"
      :call-number="callNumbers.get(callIdOf(event))"
      :offset="showOffset(Date.parse(event.time) - start)"
    />
  </ol>
</template>

<style scoped>
ol {
  margin: 0;
  padding: 0 14px;
  list-style: none;
  /* Nothing in a part moves another, so the browser lays out and paints one at a time. */
  contain: content;
}

/* The line between two rows, where one part ends. */
ol + ol::before {
  content: '';
  display: block;
  border-top: 1px solid var(--border);
}
</style>
