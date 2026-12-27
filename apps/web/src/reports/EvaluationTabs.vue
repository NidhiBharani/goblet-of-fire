<script setup lang="ts">
import PageTabs from '../ui/PageTabs.vue';
import { useAwaitingDiagnosis } from '../experiments/awaiting-diagnosis';
defineProps<{ projectId: string }>();
const { query } = useAwaitingDiagnosis();
</script>
<template>
  <PageTabs label="Evaluation">
    <RouterLink :to="{ path: '/projects/' + projectId + '/experiments', query }"
      >Experiments</RouterLink
    >
    <RouterLink
      :to="{ name: 'runs', params: { projectId }, query }"
      :aria-current="$route.name === 'run' || $route.name === 'runs' ? 'page' : undefined"
      >Runs</RouterLink
    >
  </PageTabs>
</template>
