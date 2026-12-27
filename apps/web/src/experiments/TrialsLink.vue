<script setup lang="ts">
import { RouterLink } from 'vue-router';
import { useAwaitingDiagnosis } from './awaiting-diagnosis';
defineProps<{ filters?: Record<string, string | undefined> }>();
const { query } = useAwaitingDiagnosis();
</script>
<template>
  <RouterLink class="link" :to="{ name: 'experiment-trials', query: { ...query, ...filters } }"
    ><slot
  /></RouterLink>
</template>
