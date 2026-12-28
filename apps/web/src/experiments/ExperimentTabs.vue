<script setup lang="ts">
import PageTabs from '../ui/PageTabs.vue';
import ReportHistory from './ReportHistory.vue';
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
  props.started ? { label: 'Failures', page: 'experiment-failures' } : { label: 'Failures' },
  ...(props.started ? [{ label: 'Trials', page: 'experiment-trials' }] : []),
  props.started ? { label: 'Validity', page: 'experiment-validity' } : { label: 'Validity' },
  props.started ? { label: 'Report', page: 'experiment-report' } : { label: 'Report' },
]);
</script>

<template>
  <PageTabs label="Experiment">
    <template v-for="{ label, page } in tabs" :key="label">
      <RouterLink v-if="page" :to="{ name: page, params: { projectId, experimentId }, query }">
        {{ label }}
      </RouterLink>
      <span v-else aria-disabled="true" title="Not available yet">{{ label }}</span>
    </template>
  </PageTabs>
  <ReportHistory v-if="$route.name === 'experiment-report'" :project-id :experiment-id />
</template>
