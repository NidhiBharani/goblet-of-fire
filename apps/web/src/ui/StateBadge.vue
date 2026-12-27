<script setup lang="ts">
import {
  Check,
  CircleDashed,
  CircleDot,
  Info,
  LockKeyhole,
  Minus,
  TriangleAlert,
  X,
} from '@lucide/vue';

/** A state in words with an icon, so colour is never the only sign. */
defineProps<{
  tone: 'good' | 'bad' | 'warn' | 'neutral';
  /** What the tone's own icon does not say: it waits, goes on now, is locked, or is over. */
  sign?: 'waiting' | 'live' | 'locked' | 'over' | undefined;
}>();

const icons = { good: Check, bad: X, warn: TriangleAlert, neutral: Minus };
const signs = { waiting: CircleDashed, live: CircleDot, locked: LockKeyhole, over: Info };
</script>

<template>
  <span class="badge" :class="tone">
    <component
      :is="sign ? signs[sign] : icons[tone]"
      :size="12"
      :stroke-width="2.4"
      aria-hidden="true"
    />
    <span><slot /></span>
  </span>
</template>

<style scoped>
.badge {
  display: inline-flex;
  align-items: flex-start;
  gap: 5px;
  max-width: 100%;
  padding: 1px 8px 1px 6px;
  border-radius: 5px;
  font-weight: 600;
}

svg {
  flex: none;
  margin-top: 3.5px;
}

.good {
  color: var(--good);
  background: var(--good-bg);
}

.bad {
  color: var(--bad);
  background: var(--bad-bg);
}

.warn {
  color: var(--warn);
  background: var(--warn-bg);
}

.neutral {
  color: var(--muted);
  background: var(--track);
}
</style>
