<script setup lang="ts">
import { inject, type ComputedRef } from 'vue';
import { RouterLink } from 'vue-router';
import { useAwaitingDiagnosis } from './awaiting-diagnosis';
defineProps<{ filters?: Record<string, string | undefined> }>();
const scoreVersion = inject<ComputedRef<string | undefined>>('comparisonScore');
const { query } = useAwaitingDiagnosis();
</script>
<template>
  <RouterLink
    class="link"
    :to="{ name: 'experiment-trials', query: { ...query, scoreVersion, ...filters } }"
    ><slot
  /></RouterLink>
</template>
