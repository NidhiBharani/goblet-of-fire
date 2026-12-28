<script setup lang="ts">
import { inject, type ComputedRef } from 'vue';
import { RouterLink } from 'vue-router';
import { useAwaitingDiagnosis } from './awaiting-diagnosis';
defineProps<{ filters?: Record<string, string | undefined> }>();
/** A figure that leads to the trials behind it. It keeps the look of the figure it is on. */
const scoreVersion = inject<ComputedRef<string | undefined> | undefined>(
  'comparisonScore',
  undefined,
);
const { query } = useAwaitingDiagnosis();
</script>
<template>
  <RouterLink
    class="evidence"
    :to="{ name: 'experiment-trials', query: { ...query, scoreVersion, ...filters } }"
    ><slot
  /></RouterLink>
</template>

<style scoped>
.evidence {
  text-decoration: underline;
  text-decoration-color: var(--border-strong);
  text-underline-offset: 3px;
}

.evidence:hover {
  text-decoration-color: currentColor;
}
</style>
