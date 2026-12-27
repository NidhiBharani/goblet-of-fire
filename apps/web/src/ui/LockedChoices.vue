<script setup lang="ts">
import { LockKeyhole } from '@lucide/vue';
import { computed } from 'vue';

/**
 * Why some choices of the selects above it cannot be chosen. An option of a select has no room for a
 * reason, so the select only disables it and this says why. Names with one reason share a line.
 */
const props = defineProps<{ choices: { name: string; reason: string }[] }>();
const reasons = computed(() => {
  const names = new Map<string, string[]>();
  for (const { name, reason } of props.choices)
    names.set(reason, [...(names.get(reason) ?? []), name]);
  return [...names];
});
</script>

<template>
  <details v-if="choices.length">
    <summary>
      <LockKeyhole :size="13" aria-hidden="true" /> {{ choices.length }} locked
      {{ choices.length === 1 ? 'choice' : 'choices' }}
    </summary>
    <dl class="values">
      <template v-for="[reason, names] in reasons" :key="reason">
        <dt>{{ names.join(', ') }}</dt>
        <dd>{{ reason }}</dd>
      </template>
    </dl>
  </details>
</template>

<style scoped>
svg {
  vertical-align: -2px;
  color: var(--muted);
}

.values {
  grid-template-columns: minmax(110px, 1fr) minmax(0, 2fr);
  margin-top: 8px;
}
</style>
