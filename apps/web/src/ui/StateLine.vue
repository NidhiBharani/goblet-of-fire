<script setup lang="ts">
import { Check, Info, LockKeyhole, TriangleAlert, X } from '@lucide/vue';

/** A checked thing in a list or a cell: its state as an icon, then a sentence. A state of one or two words is a `StateBadge`. */
defineProps<{
  tone: 'good' | 'bad' | 'warn' | 'neutral' | 'locked';
  /** The state in a word, for what the icon alone does not say. */
  state?: string | undefined;
}>();
const icons = { good: Check, bad: X, warn: TriangleAlert, neutral: Info, locked: LockKeyhole };
</script>

<template>
  <span class="line" :class="tone">
    <component :is="icons[tone]" :size="14" :stroke-width="2" aria-hidden="true" />
    <span
      ><b v-if="state">{{ state + '. ' }}</b
      ><slot
    /></span>
  </span>
</template>

<style scoped>
.line {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  min-width: 0;
  overflow-wrap: break-word;
}

svg {
  flex: none;
  margin-top: 2.5px;
  color: var(--muted);
}

.good > svg {
  color: var(--good);
}

.bad > svg,
.bad b {
  color: var(--bad);
}

.warn > svg,
.warn b {
  color: var(--warn);
}

.locked {
  color: var(--muted);
}
</style>
