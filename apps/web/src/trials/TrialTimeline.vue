<script setup lang="ts">
import type { TrialAnswer } from '@goblet/api/trial';
import type { TraceEvent } from '@goblet/contracts';
import { computed, onScopeDispose, ref, watch } from 'vue';
import AppCard from '../ui/AppCard.vue';
import AppNote from '../ui/AppNote.vue';
import { counted } from '../ui/words';
import { callIdOf } from './trace-names';
import TimelinePart from './TimelinePart.vue';

/** The trace of one attempt, in order. */
const props = defineProps<{
  trace: TraceEvent[];
  attemptEnded: boolean;
  chat?: boolean;
  cutOffAfter?: number | null;
  steps?: TrialAnswer['attempts'][number]['steps'] | undefined;
}>();

const numbers = computed(() => new Map(props.steps?.map((s) => [s.position, s.step])));
const start = computed(() =>
  props.trace.reduce((first, { time }) => Math.min(first, Date.parse(time)), Infinity),
);

/**
 * A trace can have thousands of events. Its rows are added a part at a time, so that the page opens and
 * answers at once, and all of them are in it a moment later: the browser's search, the keyboard and a
 * screen reader need every row, which virtual rows would take away.
 */
const PART = 100;
const added = ref(1);
const parts = computed(() =>
  Array.from({ length: Math.ceil(props.trace.length / PART) }, (_, part) => part * PART),
);
const complete = computed(() => added.value >= parts.value.length);
let timer: ReturnType<typeof setTimeout> | undefined;
watch(
  [added, complete],
  () => {
    clearTimeout(timer);
    // A timer and not a frame: a page in the background has no frames, and is still complete.
    if (!complete.value) timer = setTimeout(() => (added.value += 1));
  },
  { immediate: true, flush: 'post' },
);
onScopeDispose(() => {
  clearTimeout(timer);
});

/** Tool calls by number, from 1. Several can be going on at once, and each result names its own. */
const callNumbers = computed(() => {
  const ids = props.trace.filter(({ type }) => type === 'tool_call').map(callIdOf);
  return new Map([...new Set(ids)].map((id, index) => [id, index + 1]));
});
</script>

<template>
  <AppCard flush :title="chat ? 'Steps' : 'Timeline'">
    <template v-if="trace.length > 0" #aside>{{ counted(trace.length, 'event') }}</template>
    <div v-if="trace.length > 0" class="parts" :aria-busy="!complete">
      <TimelinePart
        v-for="from in parts.slice(0, added)"
        :key="from"
        :from="from"
        :to="from + PART"
        :trace="trace"
        :steps="numbers"
        :chat="chat"
        :call-numbers="callNumbers"
        :start="start"
      />
    </div>
    <p v-else class="muted none">{{ attemptEnded ? 'No events' : 'No events yet' }}</p>
    <div v-if="cutOffAfter != null" class="none">
      <AppNote tone="warn" announce>Trace cut off after event {{ cutOffAfter }}.</AppNote>
    </div>
  </AppCard>
</template>

<style scoped>
.parts {
  padding-bottom: 4px;
}

.none {
  padding: 12px 14px;
}
</style>
