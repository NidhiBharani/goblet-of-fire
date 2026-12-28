<script setup lang="ts">
import {
  Check,
  CircleDashed,
  CircleDot,
  Diamond,
  Info,
  LockKeyhole,
  Minus,
  Triangle,
  TriangleAlert,
  X,
} from '@lucide/vue';

/** A state in words with an icon, so colour is never the only sign. */
defineProps<{
  tone: 'good' | 'bad' | 'warn' | 'neutral';
  /**
   * What the tone's own icon does not say: it waits, goes on now, is locked or is over, or the
   * change is a rise, a fall or not known.
   */
  sign?: 'waiting' | 'live' | 'locked' | 'over' | 'rise' | 'fall' | 'unsure' | undefined;
  /** For a column no wider than the word: the icon stands over it, without a tint. */
  narrow?: boolean;
}>();

const icons = { good: Check, bad: X, warn: TriangleAlert, neutral: Minus };
const signs = {
  waiting: CircleDashed,
  live: CircleDot,
  locked: LockKeyhole,
  over: Info,
  rise: Triangle,
  fall: Triangle,
  unsure: Diamond,
};
</script>

<template>
  <span class="badge" :class="[tone, { narrow }]">
    <component
      :is="sign ? signs[sign] : icons[tone]"
      :size="12"
      :stroke-width="2.4"
      :class="sign"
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
  width: fit-content;
  max-width: 100%;
  padding: 1px 8px 1px 6px;
  border-radius: 5px;
  font-weight: 600;
}

svg {
  flex: none;
  /* In the middle of the first line, whatever the size of the text. */
  margin-top: calc((1lh - 12px) / 2);
}

.rise,
.fall {
  fill: currentColor;
  scale: 0.8;
}

.fall {
  rotate: 180deg;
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

.narrow {
  flex-direction: column;
  align-items: center;
  gap: 0;
  padding: 0;
  background: none;
  font-weight: 500;
}
</style>
