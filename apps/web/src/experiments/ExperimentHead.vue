<script setup lang="ts">
import PageHead from '../ui/PageHead.vue';
import type { ExperimentAnswer } from '@goblet/api/experiment';
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import ItemActions from '../project-settings/ItemActions.vue';
import StateBadge from '../ui/StateBadge.vue';
import ExperimentStateBadge from './ExperimentStateBadge.vue';
import ExperimentTabs from './ExperimentTabs.vue';
import { showMoment } from './show-moment';

/** The top of every page of an experiment: its name, its state, when its plan was locked, what it was copied from and the tabs. */
const props = defineProps<{ projectId: string; experiment: ExperimentAnswer }>();

const lockedAt = computed(() => {
  const at = props.experiment.lock?.at;
  return at === undefined ? undefined : showMoment(at);
});
</script>

<template>
  <PageHead :title="experiment.name">
    <template #breadcrumb>
      <RouterLink :to="`/projects/${projectId}/experiments`">Experiments</RouterLink> /
      {{ experiment.name }}
    </template>

    <template #state
      ><ExperimentStateBadge :state="experiment.state" /><StateBadge
        v-if="experiment.archivedAt"
        tone="neutral"
        sign="over"
        >Archived</StateBadge
      ></template
    >
    <span v-if="lockedAt" class="muted">Plan locked {{ lockedAt }}</span>
    <span v-if="experiment.follows" class="muted"
      >Follow-up to
      <RouterLink
        class="link"
        :to="`/projects/${projectId}/experiments/${experiment.follows.id}/results`"
        >{{ experiment.follows.name }}</RouterLink
      >
    </span>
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
    <span v-if="experiment.repeatedFrom" class="muted">
      Repeated from
      <RouterLink
        class="link"
        :to="{
          name: 'experiment-validity',
          params: { projectId, experimentId: experiment.repeatedFrom.id },
        }"
        >{{ experiment.repeatedFrom.name }}</RouterLink
      >
    </span>
    <slot />

    <template #actions
      ><div class="page-actions">
        <ItemActions
          :id="experiment.id"
          :project-id="projectId"
          kind="experiment"
          :name="experiment.name"
          :owner-id="experiment.owner.id"
          :archived-at="experiment.archivedAt"
          :running="['running', 'paused'].includes(experiment.state)"
        /><slot v-if="!experiment.archivedAt" name="actions" /></div
    ></template>
  </PageHead>
  <ExperimentTabs
    :project-id="projectId"
    :experiment-id="experiment.id"
    :started="experiment.lock !== null"
  />
</template>
