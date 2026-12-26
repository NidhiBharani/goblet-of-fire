<script setup lang="ts">
import { Check, Minus, TriangleAlert, X } from '@lucide/vue';

/** A state in words with an icon, so colour is never the only sign. */
defineProps<{ tone: 'good' | 'bad' | 'warn' | 'neutral' }>();

const icons = { good: Check, bad: X, warn: TriangleAlert, neutral: Minus };
</script>

<template>
  <span class="badge" :class="tone">
    <component :is="icons[tone]" :size="12" :stroke-width="2.4" aria-hidden="true" />
    <slot />
  </span>
</template>

<style scoped>
.badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 8px 1px 6px;
  border-radius: 5px;
  font-weight: 600;
  white-space: nowrap;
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
