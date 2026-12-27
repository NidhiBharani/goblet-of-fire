<script setup lang="ts">
import type { TrialAnswer } from '@goblet/api/trial';
import type { TraceEvent } from '@goblet/contracts';
import { computed } from 'vue';
import { showOffset } from './trace-figures';
import TraceRow from './TraceRow.vue';

/** The trace of one attempt, in order. */
const props = defineProps<{
  trace: TraceEvent[];
  attemptEnded: boolean;
  chat?: boolean;
  cutOffAfter?: number | null;
  steps?: TrialAnswer['attempts'][number]['steps'] | undefined;
}>();

const numbers = computed(() => new Map(props.steps?.map((s) => [s.position, s.step])));
const start = computed(() => Math.min(...props.trace.map(({ time }) => Date.parse(time))));

/** Tool calls by number, from 1. Several can be going on at once, and each result names its own. */
const callNumbers = computed(() => {
  const ids = props.trace.filter(({ type }) => type === 'tool_call').map(callIdOf);
  return new Map([...new Set(ids)].map((id, index) => [id, index + 1]));
});

function callIdOf(event: TraceEvent): string | undefined {
  return event.type === 'tool_call' || event.type === 'tool_result' ? event.call_id : undefined;
}
</script>

<template>
  <section class="card" aria-labelledby="timeline">
    <h2 id="timeline">{{ chat ? 'Steps' : 'Timeline' }}</h2>
    <ol v-if="trace.length > 0">
      <TraceRow
        v-for="(event, index) in trace"
        :key="index"
        :event="event"
        :step="numbers.get(index + 1)"
        :chat="chat"
        :call-number="callNumbers.get(callIdOf(event))"
        :offset="showOffset(Date.parse(event.time) - start)"
      />
    </ol>
    <p v-else class="muted none">{{ attemptEnded ? 'No events' : 'No events yet' }}</p>
    <p v-if="cutOffAfter != null" role="status" class="none">
      Trace cut off after event {{ cutOffAfter }}.
    </p>
  </section>
</template>

<style scoped>
.card {
  padding: 0;
}

h2 {
  padding: 8px 14px;
  border-bottom: 1px solid var(--border);
  border-radius: 8px 8px 0 0;
  background: var(--quiet);
}

ol {
  margin: 0;
  padding: 2px 14px 4px;
  list-style: none;
}

.none {
  padding: 12px 14px;
}
</style>
