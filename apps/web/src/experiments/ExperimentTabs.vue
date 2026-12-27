<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { useAwaitingDiagnosis } from './awaiting-diagnosis';

/**
 * The row every page of an experiment shares. A tab with no screen yet is not available, nor are Run,
 * Results and Validity in a draft.
 */
const props = defineProps<{ projectId: string; experimentId: string; started: boolean }>();
const { query } = useAwaitingDiagnosis();

const tabs = computed((): { label: string; page?: string }[] => [
  { label: 'Plan', page: 'experiment-plan' },
  { label: 'Settings', page: 'experiment-settings' },
  props.started ? { label: 'Run', page: 'experiment-run' } : { label: 'Run' },
  props.started ? { label: 'Results', page: 'experiment-results' } : { label: 'Results' },
  { label: 'Failures' },
  props.started ? { label: 'Validity', page: 'experiment-validity' } : { label: 'Validity' },
  { label: 'Report' },
]);
</script>

<template>
  <nav aria-label="Experiment">
    <template v-for="{ label, page } in tabs" :key="label">
      <RouterLink v-if="page" :to="{ name: page, params: { projectId, experimentId }, query }">
        {{ label }}
      </RouterLink>
      <span v-else aria-disabled="true" title="Not available yet">{{ label }}</span>
    </template>
  </nav>
</template>

<style scoped>
nav {
  display: flex;
  gap: 2px;
  overflow-x: auto;
  border-bottom: 1px solid var(--border);
}

nav > * {
  padding: 7px 10px 8px;
  border-bottom: 2px solid transparent;
  color: var(--muted);
  font-weight: 500;
  white-space: nowrap;
}

a:hover {
  color: var(--text);
}

a:focus-visible {
  outline-offset: -2px;
}

[aria-current] {
  border-bottom-color: var(--accent);
  color: var(--text);
  font-weight: 600;
}

[aria-disabled] {
  color: #626a7d;
  cursor: default;
}

@media (max-width: 860px) {
  nav > * {
    padding: 13px 10px;
  }
}
</style>
