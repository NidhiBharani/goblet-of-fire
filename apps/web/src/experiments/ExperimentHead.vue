<script setup lang="ts">
import type { ExperimentAnswer } from '@goblet/api/experiment';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import ExperimentStateBadge from './ExperimentStateBadge.vue';
import ExperimentTabs from './ExperimentTabs.vue';

/** The top of every page of an experiment: its name, its state, when its plan was locked, what it was copied from and the tabs. */
const props = defineProps<{ projectId: string; experiment: ExperimentAnswer }>();

const lockedAt = computed(() => {
  const at = props.experiment.lock?.at;
  if (at === undefined) return undefined;
  return new Date(at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
});
</script>

<template>
  <header class="page-head">
    <div>
      <p class="crumb">
        <RouterLink :to="`/projects/${projectId}/experiments`">Experiments</RouterLink> /
        {{ experiment.name }}
      </p>
      <div class="page-title">
        <h1>{{ experiment.name }}</h1>
        <ExperimentStateBadge :state="experiment.state" />
        <span v-if="lockedAt" class="muted">Plan locked {{ lockedAt }}</span>
        <span v-if="experiment.copiedFrom" class="muted">
          Copied from
          <RouterLink
            class="link"
            :to="{
              name: 'experiment-plan',
              params: { projectId, experimentId: experiment.copiedFrom.id },
            }"
          >
            {{ experiment.copiedFrom.name }}
          </RouterLink>
        </span>
        <slot />
      </div>
    </div>
    <slot name="actions" />
  </header>
  <ExperimentTabs
    :project-id="projectId"
    :experiment-id="experiment.id"
    :started="experiment.lock !== null"
  />
</template>
