<script setup lang="ts">
import { RouterLink } from 'vue-router';
import ErrorNote from '../ui/ErrorNote.vue';
import PageHead from '../ui/PageHead.vue';
import ExperimentTabs from './ExperimentTabs.vue';

/** Why a page of an experiment has nothing, or not all, to show. Without the experiment it stands in for its head. */
defineProps<{
  projectId: string;
  experimentId: string;
  /** The experiment itself was read, so the page has its head. */
  read: boolean;
  retry: ((() => unknown) | undefined)[];
}>();
</script>

<template>
  <template v-if="!read">
    <PageHead title="Experiment"
      ><template #breadcrumb
        ><RouterLink :to="`/projects/${projectId}/experiments`">Experiments</RouterLink> /
        Experiment</template
      ></PageHead
    >
    <!-- An experiment that is not there has no other pages. -->
    <ExperimentTabs v-if="retry.some(Boolean)" :project-id :experiment-id started />
  </template>
  <ErrorNote :what="read ? undefined : 'Experiment'" :retry><slot /></ErrorNote>
</template>
