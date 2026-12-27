<script setup lang="ts">
import { Check, Info, LockKeyhole, TriangleAlert, X } from '@lucide/vue';

/** Something the reader has to know here, with what to do about it in `actions`. */
withDefaults(
  defineProps<{
    tone?: 'good' | 'bad' | 'warn' | 'neutral';
    /** It appeared because of what the person did, so a screen reader says it. */
    announce?: boolean;
    /** What it is about is kept back for now. */
    locked?: boolean;
  }>(),
  { tone: 'neutral' },
);
const icons = { good: Check, bad: X, warn: TriangleAlert, neutral: Info };
</script>

<template>
  <div
    class="note"
    :class="tone"
    :role="announce ? (tone === 'bad' ? 'alert' : 'status') : undefined"
  >
    <component
      :is="locked ? LockKeyhole : icons[tone]"
      :size="14"
      :stroke-width="2"
      aria-hidden="true"
    />
    <div class="text"><slot /></div>
    <div v-if="$slots.actions" class="page-actions"><slot name="actions" /></div>
  </div>
</template>

<style scoped>
.note {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--quiet);
}

/* One line of text stands level with its buttons. */
.note:has(> .page-actions) {
  align-items: center;
}

svg {
  flex: none;
  margin-top: 2.5px;
  color: var(--muted);
}

.text {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.note:has(> .page-actions) > svg {
  margin-top: 0;
}

.good {
  border-color: var(--good-line);
  background: var(--good-surface);
}

.good > svg {
  color: var(--good);
}

.bad {
  border-color: var(--bad-line);
  background: var(--bad-surface);
}

.bad > svg {
  color: var(--bad);
}

.warn {
  border-color: var(--warn-line);
  background: var(--warn-surface);
}

.warn > svg {
  color: var(--warn);
}

@media (max-width: 860px) {
  .page-actions {
    width: 100%;
  }
}
</style>
